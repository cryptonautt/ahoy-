// Cutscene overlay (docs/CUTSCENES.md): letterbox bars, the speaker caption, the "hold Esc to skip" hint and the
// fallback shard filter. It hides the HUD while a cutscene plays. Driven every frame by world/index.ts, which owns the
// director; this module only draws. It injects its own stylesheet so it needs no import in main.ts.
import { director } from '../world/cutscene';

const CSS = `
.cs-layer{position:fixed;inset:0;z-index:40;pointer-events:none;display:none;font-family:system-ui,sans-serif}
.cs-layer.on{display:block}
.cs-bar{position:absolute;left:0;right:0;background:#000;height:0}
.cs-top{top:0}.cs-bot{bottom:0}
.cs-cap{position:absolute;left:50%;transform:translateX(-50%);max-width:min(760px,86vw);text-align:center;color:#f3ead2;
 text-shadow:0 2px 8px #000,0 0 2px #000;opacity:0;transition:opacity .35s}
.cs-cap.show{opacity:1}
.cs-who{display:block;font-size:12px;letter-spacing:.18em;text-transform:uppercase;margin-bottom:4px}
.cs-text{display:block;font-size:clamp(16px,2.4vw,24px);font-style:italic}
.cs-skip{position:absolute;right:18px;font-size:12px;color:#e4c680;opacity:.75}
.cs-skip i{display:block;height:3px;margin-top:4px;background:#e4c680;width:0;transform-origin:left}
body.cs-playing #ui,body.cs-playing #tutorial{visibility:hidden}
body.cs-playing a[href="/?cast=1"]{display:none!important}
`;

const BAR_FRAC = 0.115; // 2.35:1 on a 16:9 screen is ≈ 12% top and bottom

export class CutsceneOverlay {
  private root = document.createElement('div');
  private top = document.createElement('div');
  private bot = document.createElement('div');
  private cap = document.createElement('div');
  private who = document.createElement('span');
  private text = document.createElement('span');
  private skip = document.createElement('div');
  private skipFill = document.createElement('i');
  private escDown = false;
  private shown = false;
  private lastCap: unknown = null;

  constructor() {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.append(style);
    this.root.className = 'cs-layer';
    this.top.className = 'cs-bar cs-top';
    this.bot.className = 'cs-bar cs-bot';
    this.cap.className = 'cs-cap';
    this.who.className = 'cs-who';
    this.text.className = 'cs-text';
    this.cap.append(this.who, this.text);
    this.skip.className = 'cs-skip';
    this.skip.append(document.createTextNode('Hold Esc to skip'), this.skipFill);
    this.root.append(this.top, this.bot, this.cap, this.skip);
    document.body.append(this.root);
    // Capture phase: Esc belongs to the cutscene while one plays (no settings menu popping up under it).
    addEventListener('keydown', (e) => { if (e.key === 'Escape' && director.active) { this.escDown = true; e.stopPropagation(); e.preventDefault(); } }, true);
    addEventListener('keyup', (e) => { if (e.key === 'Escape') this.escDown = false; }, true);
    addEventListener('blur', () => { this.escDown = false; });
  }

  /** Per-frame: feeds the skip key to the director and mirrors its state into the DOM. */
  update(dt: number): void {
    director.holdSkip(dt, this.escDown);
    const s = director.state();
    if (s.active !== this.shown) {
      this.shown = s.active;
      this.root.classList.toggle('on', s.active);
      document.body.classList.toggle('cs-playing', s.active);
      if (!s.active) { this.escDown = false; this.cap.classList.remove('show'); this.lastCap = null; }
    }
    if (!s.active) return;
    const h = `${(s.letterbox * BAR_FRAC * 100).toFixed(2)}vh`;
    this.top.style.height = this.bot.style.height = h;
    this.cap.style.bottom = `calc(${h} + 24px)`;
    this.skip.style.top = `calc(${h} + 14px)`;
    if (s.caption !== this.lastCap) {
      this.lastCap = s.caption;
      if (s.caption) {
        this.who.textContent = s.caption.who;
        this.who.style.color = s.caption.color ?? '#e4c680';
        this.text.textContent = s.caption.text;
      }
      this.cap.classList.toggle('show', !!s.caption);
    }
    this.skipFill.style.width = s.skipProgress > 0 ? `${Math.round(s.skipProgress * 100)}%` : '0';
    this.skip.style.opacity = s.skipProgress > 0 ? '1' : '';
  }
}

