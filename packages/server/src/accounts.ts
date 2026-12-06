import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ACCOUNTS } from '@ahoy/shared';
import { RateLimiter } from './util.js';

interface Account { username: string; profileId: string; salt: string; hash: string }
const AUTH_ATTEMPTS = 5, AUTH_WINDOW_SEC = 60, KEY_BYTES = 64, MAX_PENDING_HASHES = 4;
function hash(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => scrypt(password, salt, KEY_BYTES, (err, key) => err ? reject(err) : resolve(key)));
}
/** Hashes are salted scrypt defaults (N=16384,r=8,p=1), never plaintext. A bounded
 * global work queue and per-IP/connection buckets prevent hashing DoS. */
export class Accounts {
  private rows = new Map<string, Account>();
  private attempts = new Map<string, { limiter: RateLimiter; seenAt: number }>();
  private reserved = new Set<string>();
  private reservedProfiles = new Set<string>();
  private pending = 0;
  private file: string | null;
  constructor(dataDir: string | null) {
    this.file = dataDir ? join(dataDir, 'accounts.json') : null;
    if (this.file && existsSync(this.file)) {
      const rows = JSON.parse(readFileSync(this.file, 'utf8')) as Account[];
      for (const row of rows) {
        if (!row.username || !row.profileId || !/^[a-f0-9]{32}$/.test(row.salt) || !/^[a-f0-9]{128}$/.test(row.hash)) throw new Error('Invalid accounts store');
        this.rows.set(row.username.toLowerCase(), row);
      }
    }
  }
  private save() {
    if (!this.file) return;
    mkdirSync(join(this.file, '..'), { recursive: true });
    writeFileSync(this.file + '.tmp', JSON.stringify([...this.rows.values()]), { mode: 0o600 });
    renameSync(this.file + '.tmp', this.file);
  }
  private allow(key: string, now: number): boolean {
    for (const [k, row] of this.attempts) if (now - row.seenAt > AUTH_WINDOW_SEC * 2000) this.attempts.delete(k);
    let row = this.attempts.get(key);
    if (!row) { row = { limiter: new RateLimiter(AUTH_ATTEMPTS, AUTH_ATTEMPTS / AUTH_WINDOW_SEC, now), seenAt: now }; this.attempts.set(key, row); }
    row.seenAt = now; return row.limiter.take(now);
  }
  async authenticate(kind: 'register' | 'login', username: string, password: string, profileId: string, connId: number, ip: string, now: number): Promise<{ profileId: string; username: string }> {
    if (!this.allow(`conn:${connId}`, now) || !this.allow(`ip:${ip}`, now)) throw new Error('Too many account attempts; try again later');
    if (!/^[A-Za-z0-9_]+$/.test(username) || username.length < ACCOUNTS.usernameMin || username.length > ACCOUNTS.usernameMax || password.length < ACCOUNTS.passwordMin || password.length > ACCOUNTS.passwordMax) throw new Error('Invalid account credentials');
    if (this.pending >= MAX_PENDING_HASHES) throw new Error('Account service busy; try again');
    const key = username.toLowerCase();
    if (kind === 'register' && (this.rows.has(key) || this.reserved.has(key) || this.reservedProfiles.has(profileId) || [...this.rows.values()].some(a => a.profileId === profileId))) throw new Error('Account already exists');
    if (kind === 'register') { this.reserved.add(key); this.reservedProfiles.add(profileId); }
    this.pending++;
    try {
      if (kind === 'register') {
        const salt = randomBytes(16).toString('hex'), digest = await hash(password, salt);
        const account = { username, profileId, salt, hash: digest.toString('hex') };
        this.rows.set(key, account);
        try { this.save(); } catch (error) { this.rows.delete(key); throw error; }
        return { profileId, username };
      }
      const row = this.rows.get(key);
      // Also perform scrypt for nonexistent names to avoid the cheap lookup timing oracle.
      const actual = await hash(password, row?.salt ?? '00000000000000000000000000000000');
      const expected = row ? Buffer.from(row.hash, 'hex') : Buffer.alloc(KEY_BYTES);
      if (!timingSafeEqual(actual, expected) || !row) throw new Error('Invalid username or password');
      return { profileId: row.profileId, username: row.username };
    } finally { this.pending--; if (kind === 'register') { this.reserved.delete(key); this.reservedProfiles.delete(profileId); } }
  }
}
