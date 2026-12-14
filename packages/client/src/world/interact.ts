// The client's single interaction registry (spec §19). Every goal registers its Interactables here; onfoot.ts resolves
// ONE winner per frame for the walker (or the ship, while aboard) and F / the touch context button activates it.
// See shared/src/interact.ts for the contract and priority convention.
import { InteractRegistry } from '@ahoy/shared';

export const interactRegistry = new InteractRegistry();
