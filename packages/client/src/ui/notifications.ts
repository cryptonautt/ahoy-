// One switch for the pop-up messages that appear over the game while you play: the event feed (new animal, island arrival, camera
// changes, trade results, level-ups, errors), the quest reward line and the island hazard / gate banner. Off by request. Nothing is
// removed from the game's state (store.toasts keeps filling, the tutorial still reads it): only the on-screen display is skipped.
// Set `enabled` to true to bring them all back.
export const NOTIFICATIONS = { enabled: false };
