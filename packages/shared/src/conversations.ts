// Conversations: characters that stand near each other talk, a line at a time, and greet a player who walks up.
//
// Pure and renderer-free. The client feeds a ConversationPlanner the characters that are around (villagers of an island,
// the NPC hands on a deck) every frame; it pairs up neighbours who are free, picks an exchange that fits who they are, the
// hour, the weather and the island, and says which line is being spoken now and who each talker should face. Drawing the
// speech bubbles is the client's job (world/speech.ts). Nothing here is networked: talk is scenery, each client has its own.

/** Who is talking: a villager role, or a ship's hand / captain. */
export type SpeakerKind = 'villager' | 'merchant' | 'fisher' | 'guard' | 'child' | 'elder' | 'farmer' | 'sailor' | 'captain';

export interface Speaker {
  id: string;
  x: number;
  z: number;
  kind: SpeakerKind;
  /** Standing about (not walking, not hidden): able to start or carry on a conversation. */
  free: boolean;
}

export type TalkTime = 'morning' | 'day' | 'evening' | 'night';
export type TalkWeather = 'fair' | 'rain' | 'storm';

export interface TalkContext {
  place: 'village' | 'deck';
  time: TalkTime;
  weather: TalkWeather;
  /** The island the talkers live on (village talk has island rumours). */
  islandId?: string;
}

/** One exchange: lines alternate between the opener (even) and the other talker (odd). */
export interface Exchange {
  lines: readonly string[];
  place?: 'village' | 'deck';
  time?: readonly TalkTime[];
  weather?: readonly TalkWeather[];
  /** The opener must be one of these. */
  opener?: readonly SpeakerKind[];
  /** The other talker must be one of these. */
  other?: readonly SpeakerKind[];
  island?: string;
}

const ADULTS: readonly SpeakerKind[] = ['villager', 'merchant', 'fisher', 'guard', 'elder', 'farmer'];
const HANDS: readonly SpeakerKind[] = ['sailor', 'captain'];

export const EXCHANGES: readonly Exchange[] = [
  // ── Village: any two grown-ups ──
  { place: 'village', opener: ADULTS, other: ADULTS, time: ['morning'], lines: ['Morning. Sleep well?', 'Like a stone. The gulls woke me.', 'They wake everyone.'] },
  { place: 'village', opener: ADULTS, other: ADULTS, time: ['morning'], weather: ['fair'], lines: ['Fine morning for it.', 'For what?', 'For anything at all.'] },
  { place: 'village', opener: ADULTS, other: ADULTS, time: ['day'], lines: ['Seen the sails on the horizon?', 'Three of them. None friendly.', 'They never are.'] },
  { place: 'village', opener: ADULTS, other: ADULTS, time: ['day'], lines: ['The well is running low again.', 'It always does before the rains.', 'Then let it rain.'] },
  { place: 'village', opener: ADULTS, other: ADULTS, time: ['day', 'evening'], lines: ['A captain came through yesterday.', 'Buying or taking?', 'Buying, this time.'] },
  { place: 'village', opener: ADULTS, other: ADULTS, lines: ['Have you eaten?', 'Bread and salt fish.', 'Same as ever, then.'] },
  { place: 'village', opener: ADULTS, other: ADULTS, lines: ['My roof leaks again.', 'Mine too. Stop looking at it.', 'That is no fix.', 'Works for me.'] },
  { place: 'village', opener: ADULTS, other: ADULTS, lines: ['They say the war is turning.', 'They say that every season.', 'One season it will be true.'] },
  { place: 'village', opener: ADULTS, other: ADULTS, time: ['evening'], lines: ['Coming to the tavern?', 'If you are paying.', 'I paid last time.', 'You did not.'] },
  { place: 'village', opener: ADULTS, other: ADULTS, time: ['evening'], weather: ['fair'], lines: ['Red sky tonight.', "Sailor's delight.", 'We shall see.'] },
  { place: 'village', opener: ADULTS, other: ADULTS, time: ['night'], lines: ['You are up late.', 'Could not sleep. You?', 'Someone has to watch the lamps.'] },
  { place: 'village', opener: ADULTS, other: ADULTS, time: ['night'], lines: ['Did you hear that?', 'Only the wind.', 'The wind does not howl like that.'] },
  { place: 'village', opener: ADULTS, other: ADULTS, weather: ['rain'], lines: ['This rain will not let up.', 'Good for the gardens.', 'Bad for my knees.'] },
  { place: 'village', opener: ADULTS, other: ADULTS, weather: ['storm'], lines: ['Get the shutters closed!', 'Already done. The boats?', 'Hauled up. Pray for anyone at sea.'] },
  // ── Village: by trade ──
  { place: 'village', opener: ['fisher'], other: ADULTS, time: ['morning', 'day'], lines: ['Nets came up heavy today.', 'Mackerel?', 'And one thing I threw back fast.'] },
  { place: 'village', opener: ['fisher'], other: ADULTS, lines: ['The shoals moved north.', 'Follow them, then.', 'North is where the warships are.'] },
  { place: 'village', opener: ['fisher'], other: ['fisher'], lines: ['Biggest fish I ever saw, this morning.', 'How big?', 'Bigger each time I tell it.'] },
  { place: 'village', opener: ['fisher'], other: ADULTS, weather: ['rain', 'storm'], lines: ['No boats out in this.', 'Wise.', 'Hungry, but wise.'] },
  { place: 'village', opener: ['merchant'], other: ADULTS, lines: ['Fresh stock off the last ship.', 'At the old price?', 'At a price.'] },
  { place: 'village', opener: ['merchant'], other: ADULTS, lines: ['Rum is up again.', 'Everything is up.', 'Except my takings.'] },
  { place: 'village', opener: ['merchant'], other: ['merchant'], lines: ['How is trade?', 'Slow. Yours?', 'Slower, now you ask.'] },
  { place: 'village', opener: ['guard'], other: ADULTS, lines: ['Anything to report?', 'A goat got loose.', 'I meant ships.', 'The goat was faster.'] },
  { place: 'village', opener: ['guard'], other: ADULTS, time: ['night'], lines: ['Stay near the lamps tonight.', 'Trouble?', 'Not yet. Stay near them.'] },
  { place: 'village', opener: ['guard'], other: ['guard'], lines: ['Quiet watch.', 'Do not say that.', 'Why not?', 'It never stays quiet after.'] },
  { place: 'village', opener: ['elder'], other: ADULTS, lines: ['In my day the harbour was full.', 'Of ships?', 'Of honest ones.'] },
  { place: 'village', opener: ['elder'], other: ADULTS, lines: ['The old charts show more islands.', 'Where did they go?', 'Ask the sea. It keeps what it takes.'] },
  { place: 'village', opener: ['elder'], other: ADULTS, weather: ['fair'], lines: ['Storm coming. I feel it in my hip.', 'The sky is clear.', 'My hip is never wrong.'] },
  // ── Village: children ──
  { place: 'village', opener: ['child'], other: ['child'], lines: ['Tag! You are it!', 'I was not ready!', 'Nobody ever is!'] },
  { place: 'village', opener: ['child'], other: ['child'], lines: ['I will be a captain one day.', 'Of what?', 'The biggest ship. You can be crew.'] },
  { place: 'village', opener: ['child'], other: ADULTS, lines: ['Can I go and see the ships?', 'From the shore. No further.', 'But the pirates...', 'Especially not the pirates.'] },
  { place: 'village', opener: ['child'], other: ADULTS, lines: ['Is the sea monster real?', 'Who told you that?', 'Everybody.', 'Then ask everybody.'] },
  { place: 'village', opener: ADULTS, other: ['child'], time: ['evening', 'night'], lines: ['Bed. Now.', 'The sun is still up!', 'It is not.', 'A bit of it is.'] },
  // ── Village: island rumours (what lives out in the wilds) ──
  { place: 'village', island: 'saltborn_cay', opener: ADULTS, other: ADULTS, lines: ['Goblins on the beach again.', 'Stealing?', 'Picking through the wrecks. Leave them be.'] },
  { place: 'village', island: 'saltborn_cay', opener: ADULTS, other: ADULTS, lines: ['Something took my cooking pot.', 'A goblin is wearing it.', 'On its head?', 'Suits him, honestly.'] },
  { place: 'village', island: 'sleepers_isle', opener: ADULTS, other: ADULTS, lines: ['The bull-man was on the ridge at dawn.', 'Did it see you?', 'I did not stay to ask.'] },
  { place: 'village', island: 'sleepers_isle', opener: ADULTS, other: ADULTS, lines: ['Who is the winged one by the shallows?', 'A guardian, the elders say.', 'Guarding what?', 'Nobody has dared ask.'] },
  { place: 'village', island: 'sleepers_isle', opener: ADULTS, other: ADULTS, time: ['evening', 'night'], lines: ['She walks the woods after dusk.', 'The huntress?', 'Do not say it so loud.'] },
  { place: 'village', island: 'lone_palm', opener: ADULTS, other: ADULTS, lines: ['The houndfolk lit their fire again.', 'They keep to their camp.', 'So far.'] },
  { place: 'village', island: 'lone_palm', opener: ADULTS, other: ADULTS, lines: ['One of the hound people nodded at me.', 'Did you nod back?', 'Of course. I have manners.'] },
  { place: 'village', island: 'rumour_rock', opener: ADULTS, other: ADULTS, lines: ['There is a light near the summit.', 'The Oathbreaker.', 'Then the stories are true.', 'The worst ones always are.'] },
  { place: 'village', island: 'rumour_rock', opener: ADULTS, other: ADULTS, lines: ['What oath did he break?', 'One made to this island.', 'And he stays?', 'He cannot leave. That is the curse.'] },
  { place: 'village', island: 'crescent_bay', opener: ADULTS, other: ADULTS, lines: ['The orc camp grew again.', 'How many now?', 'A chief and three brutes. And goblins.'] },
  { place: 'village', island: 'crescent_bay', opener: ADULTS, other: ADULTS, lines: ['Smell that? Orcs are curing meat.', 'Whose meat?', 'I would rather not know.'] },
  // ── Wildlife, anywhere ──
  { place: 'village', opener: ADULTS, other: ADULTS, time: ['evening', 'night'], lines: ['Wolves were close last night.', 'Keep the donkeys in.', 'And the children.'] },
  { place: 'village', opener: ADULTS, other: ADULTS, time: ['morning', 'day'], lines: ['A stag walked through the square at dawn.', 'Bold as that?', 'Bolder than our guard.'] },

  // ── On deck ──
  { place: 'deck', opener: HANDS, other: HANDS, lines: ['How long till landfall?', 'Ask the wind.', 'I am asking you.', 'Then I do not know.'] },
  { place: 'deck', opener: HANDS, other: HANDS, lines: ['This rope is rotten.', 'Everything aboard is rotten.', 'Even the cook?', 'Him most of all.'] },
  { place: 'deck', opener: HANDS, other: HANDS, lines: ['You owe me two coins.', 'From the dice?', 'From the dice.', 'Double or nothing.'] },
  { place: 'deck', opener: HANDS, other: HANDS, lines: ['Sail on the horizon?', 'A gull.', 'Big gull.', 'Then it is a sail.'] },
  { place: 'deck', opener: HANDS, other: HANDS, lines: ['What will you do with your share?', 'Buy a tavern.', 'And drink it dry.', 'That is the plan.'] },
  { place: 'deck', opener: HANDS, other: HANDS, lines: ['Powder dry?', 'Dry as your jokes.', 'Good. We may need both.'] },
  { place: 'deck', opener: HANDS, other: HANDS, lines: ['I heard the hold is taking water.', 'It always takes water.', 'More than usual?', 'Ask me when my boots are wet.'] },
  { place: 'deck', opener: HANDS, other: HANDS, lines: ['Ever seen the Drowned Crown?', 'Nobody has.', 'Somebody must have.', 'Nobody who came back.'] },
  { place: 'deck', opener: HANDS, other: HANDS, time: ['morning'], lines: ['Who had the dawn watch?', 'I did.', 'See anything?', 'The dawn.'] },
  { place: 'deck', opener: HANDS, other: HANDS, time: ['night'], lines: ['Stars are out.', 'Good. We can steer by them.', 'Can you?', 'No. But somebody can.'] },
  { place: 'deck', opener: HANDS, other: HANDS, time: ['night'], lines: ['Sing something.', 'You hate my singing.', 'I hate the quiet more.'] },
  { place: 'deck', opener: HANDS, other: HANDS, time: ['evening'], lines: ['Rum ration yet?', 'Not till the bell.', 'Ring the bell, then.'] },
  { place: 'deck', opener: HANDS, other: HANDS, weather: ['rain'], lines: ['Wet through again.', 'It is a ship. We are on the sea.', 'Does not mean I must like it.'] },
  { place: 'deck', opener: HANDS, other: HANDS, weather: ['storm'], lines: ['Hold fast!', 'I am holding!', 'Hold faster!'] },
  { place: 'deck', opener: HANDS, other: HANDS, weather: ['fair'], lines: ['Fair wind today.', 'Do not jinx it.', 'It is only wind.', 'It listens.'] },
  { place: 'deck', opener: ['captain'], other: ['sailor'], lines: ['Keep her steady.', 'Aye, captain.', 'And keep your eyes open.'] },
  { place: 'deck', opener: ['captain'], other: ['sailor'], lines: ['Is the deck scrubbed?', 'Twice, captain.', 'Then scrub it a third time.'] },
  { place: 'deck', opener: ['sailor'], other: ['captain'], lines: ['Where are we bound, captain?', 'Where the gold is.', 'And where is that?', 'Ahead. Always ahead.'] },
];

/** What a character says to a player who walks up to them. `{time}` is filled in by the hour. */
export const GREETINGS: Readonly<Record<SpeakerKind, readonly string[]>> = {
  villager: ['Ahoy there, captain.', 'Good {time} to you.', 'Mind the goats.', 'Welcome ashore.', 'You have a sailor\'s walk.'],
  merchant: ['Looking to trade, captain?', 'Best prices on the island.', 'Good {time}! See anything you like?', 'Coin first, then we talk.'],
  fisher: ['Fair tides, captain.', 'They are biting today.', 'Good {time}. Mind the nets.', 'Sea was kind this morning.'],
  guard: ['Keep the peace here, captain.', 'No trouble, now.', 'Good {time}. Move along.', 'I have my eye on you.'],
  child: ['Are you a real pirate?', 'Is that your ship?!', 'Can I see your sword?', 'Take me with you!'],
  elder: ['Good {time}, young captain.', 'I knew the sea before you did.', 'Tread gently here.', 'The island remembers its guests.'],
  farmer: ['Mind the cattle, captain.', 'Good {time}. The herd is restless.', 'Grass is good this season.', 'Cows have the right of way here.'],
  sailor: ['Captain.', 'Aye, captain?', 'All well, captain.', 'Good {time}, captain.'],
  captain: ['Fair winds to you.', 'Good {time}.'],
};

const TIME_WORD: Record<TalkTime, string> = { morning: 'morning', day: 'day', evening: 'evening', night: 'night' };

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** Whether `ex` can be opened by `a` talking to `b` in this context. */
export function exchangeFits(ex: Exchange, a: SpeakerKind, b: SpeakerKind, ctx: TalkContext): boolean {
  if (ex.place && ex.place !== ctx.place) return false;
  if (ex.time && !ex.time.includes(ctx.time)) return false;
  if (ex.weather && !ex.weather.includes(ctx.weather)) return false;
  if (ex.island && ex.island !== ctx.islandId) return false;
  if (ex.opener && !ex.opener.includes(a)) return false;
  if (ex.other && !ex.other.includes(b)) return false;
  return true;
}

export interface Script { exchange: number; /** True: the second of the pair opens. */ swapped: boolean }

/**
 * Pick an exchange for two talkers. Exchanges written for something particular (a trade, an island, the weather) are
 * preferred over the general ones; `avoid` are exchange indices heard lately. Null when nothing fits (they stay quiet).
 */
export function pickExchange(a: SpeakerKind, b: SpeakerKind, ctx: TalkContext, roll: number, avoid: readonly number[] = []): Script | null {
  const fits: { exchange: number; swapped: boolean; weight: number }[] = [];
  EXCHANGES.forEach((ex, i) => {
    for (const swapped of [false, true]) {
      if (!exchangeFits(ex, swapped ? b : a, swapped ? a : b, ctx)) continue;
      const specific = (ex.island ? 2 : 0) + (ex.weather ? 1.5 : 0) + (ex.time ? 0.5 : 0) + (ex.opener && ex.opener.length < 3 ? 1.5 : 0);
      fits.push({ exchange: i, swapped, weight: (1 + specific) * (avoid.includes(i) ? 0.02 : 1) });
      break;
    }
  });
  if (!fits.length) return null;
  let r = (((roll % 1) + 1) % 1) * fits.reduce((s, f) => s + f.weight, 0);
  for (const f of fits) { r -= f.weight; if (r <= 0) return { exchange: f.exchange, swapped: f.swapped }; }
  const last = fits[fits.length - 1];
  return { exchange: last.exchange, swapped: last.swapped };
}

/** What `kind` says to a player walking up. */
export function greetingFor(kind: SpeakerKind, ctx: TalkContext, roll: number): string {
  const list = GREETINGS[kind];
  return list[Math.floor((((roll % 1) + 1) % 1) * list.length) % list.length].replace('{time}', TIME_WORD[ctx.time]);
}

/** How long a line stays up (s): time to read it. */
export const lineSeconds = (text: string): number => 1.7 + text.length * 0.06;

export interface SpokenLine {
  /** Who says it. */
  speaker: string;
  text: string;
  /** Seconds this line has been up, and how long it stays. */
  age: number;
  dur: number;
}

export interface PlannerOptions {
  /** Two free characters this close (m) may start talking. */
  reach: number;
  /** A conversation breaks off when the two drift further apart than this (m). */
  breakAt: number;
  /** Conversations at once. */
  max: number;
  /** Only characters within this distance (m) of the listener talk (nobody talks unheard). */
  earshot: number;
  /** A player this close (m) gets a greeting. 0 = never greet. */
  greetAt: number;
  /** Seconds a talker stays quiet after a conversation: [min, max]. */
  rest: readonly [number, number];
  /** Seconds before the same character greets again. */
  greetRest: number;
}

export const DEFAULT_PLANNER: PlannerOptions = { reach: 5, breakAt: 7.5, max: 3, earshot: 45, greetAt: 3.4, rest: [14, 34], greetRest: 50 };

interface Talk { a: string; b: string; script: Script; line: number; age: number; dur: number; gap: number }
interface Greet { id: string; text: string; age: number; dur: number }

/**
 * Runs the conversations of one group of characters (a village's crowd, one ship's deck). Feed it everybody each frame.
 * Deterministic for a given seed and the same sequence of updates.
 */
export class ConversationPlanner {
  private talks: Talk[] = [];
  private greets: Greet[] = [];
  private quietUntil = new Map<string, number>();
  private greetedAt = new Map<string, number>();
  private recent: number[] = [];
  private pos = new Map<string, { x: number; z: number }>();
  private listener: { x: number; z: number } | null = null;
  private clock = 0;
  private tryAt = 1.5;
  private nextGreetAt = 0;
  private rolls = 0;
  private readonly seed: number;
  readonly opts: PlannerOptions;

  constructor(seed: string, opts: Partial<PlannerOptions> = {}) {
    this.seed = hash(seed);
    this.opts = { ...DEFAULT_PLANNER, ...opts };
  }

  private roll(): number {
    let x = (this.seed + Math.imul(++this.rolls, 0x9e3779b9)) | 0;
    x = Math.imul(x ^ (x >>> 16), 0x85ebca6b); x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35); x ^= x >>> 16;
    return (x >>> 0) / 4294967296;
  }

  private busy(id: string): boolean { return this.talks.some(t => t.a === id || t.b === id) || this.greets.some(g => g.id === id); }

  private rest(id: string): void {
    const [lo, hi] = this.opts.rest;
    this.quietUntil.set(id, this.clock + lo + (hi - lo) * this.roll());
  }

  /** `listener` is the local player (or camera) in the same coordinates as the speakers; null = nobody to hear or greet. */
  update(dt: number, speakers: readonly Speaker[], ctx: TalkContext, listener: { x: number; z: number } | null): void {
    this.clock += dt;
    this.listener = listener;
    this.pos.clear();
    const byId = new Map<string, Speaker>();
    for (const s of speakers) { byId.set(s.id, s); this.pos.set(s.id, { x: s.x, z: s.z }); }
    const heard = (s: Speaker) => !listener || Math.hypot(s.x - listener.x, s.z - listener.z) <= this.opts.earshot;

    // Carry on (or break off) the conversations under way.
    this.talks = this.talks.filter(t => {
      const a = byId.get(t.a), b = byId.get(t.b);
      if (!a || !b || !a.free || !b.free || Math.hypot(a.x - b.x, a.z - b.z) > this.opts.breakAt || !heard(a)) { this.rest(t.a); this.rest(t.b); return false; }
      t.age += dt;
      if (t.age < t.dur + t.gap) return true;
      t.line++;
      const lines = EXCHANGES[t.script.exchange].lines;
      if (t.line >= lines.length) { this.rest(t.a); this.rest(t.b); return false; }
      t.age = 0; t.dur = lineSeconds(lines[t.line]); t.gap = 0.35 + 0.4 * this.roll();
      return true;
    });
    this.greets = this.greets.filter(g => { g.age += dt; return g.age < g.dur && byId.has(g.id); });

    // A player walking up gets a word from the nearest character who is not already talking.
    if (listener && this.opts.greetAt > 0 && this.clock >= this.nextGreetAt) {
      let best: Speaker | null = null, bestD = this.opts.greetAt;
      for (const s of speakers) {
        if (!s.free || this.busy(s.id) || this.clock - (this.greetedAt.get(s.id) ?? -1e9) < this.opts.greetRest) continue;
        const d = Math.hypot(s.x - listener.x, s.z - listener.z);
        if (d < bestD) { best = s; bestD = d; }
      }
      if (best) {
        const text = greetingFor(best.kind, ctx, this.roll());
        this.greets.push({ id: best.id, text, age: 0, dur: lineSeconds(text) + 0.6 });
        this.greetedAt.set(best.id, this.clock);
        this.nextGreetAt = this.clock + 4;
      }
    }

    // Now and then two free neighbours strike up a conversation.
    if (this.clock < this.tryAt) return;
    this.tryAt = this.clock + 1.2 + 1.6 * this.roll();
    if (this.talks.length >= this.opts.max) return;
    const ready = speakers.filter(s => s.free && !this.busy(s.id) && this.clock >= (this.quietUntil.get(s.id) ?? 0) && heard(s));
    let pair: [Speaker, Speaker] | null = null, pairD = this.opts.reach;
    for (let i = 0; i < ready.length; i++) for (let j = i + 1; j < ready.length; j++) {
      const d = Math.hypot(ready[i].x - ready[j].x, ready[i].z - ready[j].z);
      if (d < pairD && d > 0.3) { pair = [ready[i], ready[j]]; pairD = d; }
    }
    if (!pair) return;
    const script = pickExchange(pair[0].kind, pair[1].kind, ctx, this.roll(), this.recent);
    if (!script) { this.rest(pair[0].id); return; }
    this.recent.push(script.exchange); if (this.recent.length > 8) this.recent.shift();
    const [a, b] = script.swapped ? [pair[1], pair[0]] : pair;
    this.talks.push({ a: a.id, b: b.id, script, line: 0, age: 0, dur: lineSeconds(EXCHANGES[script.exchange].lines[0]), gap: 0.4 });
  }

  /** The lines being spoken right now (none during the short pause between two lines). */
  lines(): SpokenLine[] {
    const out: SpokenLine[] = [];
    for (const t of this.talks) {
      if (t.age >= t.dur) continue;
      out.push({ speaker: t.line % 2 === 0 ? t.a : t.b, text: EXCHANGES[t.script.exchange].lines[t.line], age: t.age, dur: t.dur });
    }
    for (const g of this.greets) out.push({ speaker: g.id, text: g.text, age: g.age, dur: g.dur });
    return out;
  }

  /** The point a character should turn to: their conversation partner, or the player they are greeting. Null = not talking. */
  facing(id: string): { x: number; z: number } | null {
    for (const t of this.talks) {
      if (t.a === id) return this.pos.get(t.b) ?? null;
      if (t.b === id) return this.pos.get(t.a) ?? null;
    }
    if (this.listener && this.greets.some(g => g.id === id)) return this.listener;
    return null;
  }

  /** Conversations under way. */
  get active(): number { return this.talks.length; }
}

/** The talk context of a moment: the hour (0..24) and how hard it rains / blows (0..1 each). */
export function talkContext(place: 'village' | 'deck', hour: number, rain: number, storm: number, islandId?: string): TalkContext {
  const time: TalkTime = hour < 5 || hour >= 21 ? 'night' : hour < 11 ? 'morning' : hour < 17.5 ? 'day' : 'evening';
  const weather: TalkWeather = storm > 0.35 ? 'storm' : rain > 0.3 ? 'rain' : 'fair';
  return { place, time, weather, islandId };
}
