// Shop items (living players, personal AP) and abilities (dead players, team pool).
// Costs are in whole AP; convert with ap() before comparing with stored balances.
// Every ability lasts until the end of the current turn's shooting stage.

export type ShopItemId = 'ammo' | 'resupply';

export interface ShopItem {
  id: ShopItemId;
  name: string;
  desc: string;
  cost: number;
  target: 'self' | 'ally';
  amount: number;
}

export const SHOP: Record<ShopItemId, ShopItem> = {
  ammo: { id: 'ammo', name: 'Ammo', desc: '+2 bullets', cost: 3, target: 'self', amount: 2 },
  resupply: { id: 'resupply', name: 'Resupply', desc: '+2 bullets to the nearest ally', cost: 3, target: 'ally', amount: 2 },
};
export const SHOP_IDS = Object.keys(SHOP) as ShopItemId[];

export type AbilityId = 'shield' | 'doubleShot' | 'homing' | 'haste' | 'drain' | 'root' | 'fog';

export interface AbilityDef {
  id: AbilityId;
  kind: 'blessing' | 'curse';
  name: string;
  desc: string;
  cost: number;
  /** Turns the team waits before casting this ability again (1 = next turn). */
  cooldownTurns: number;
  /** Needs a majority of dead teammates when 2+ are dead. */
  voteRequired: boolean;
  icon: string;
}

export const ABILITIES: Record<AbilityId, AbilityDef> = {
  haste: {
    id: 'haste', kind: 'blessing', name: 'Tailwind', desc: 'Moves 25% further this turn',
    cost: 3, cooldownTurns: 1, voteRequired: false, icon: '»',
  },
  shield: {
    id: 'shield', kind: 'blessing', name: 'Shield', desc: 'Blocks the first 2 bullets this turn',
    cost: 5, cooldownTurns: 1, voteRequired: false, icon: '◯',
  },
  doubleShot: {
    id: 'doubleShot', kind: 'blessing', name: 'Double Shot', desc: 'Next 3 shots fire two bullets for one ammo',
    cost: 6, cooldownTurns: 2, voteRequired: false, icon: '⁑',
  },
  homing: {
    id: 'homing', kind: 'blessing', name: 'Curved Trajectory', desc: 'Bullets curve toward enemies this turn',
    cost: 7, cooldownTurns: 2, voteRequired: false, icon: '↪',
  },
  drain: {
    id: 'drain', kind: 'curse', name: 'AP Drain', desc: 'Removes 2 AP from an enemy before they shop',
    cost: 8, cooldownTurns: 2, voteRequired: false, icon: '−',
  },
  root: {
    id: 'root', kind: 'curse', name: 'Anchor', desc: 'Enemy cannot roll this turn',
    cost: 8, cooldownTurns: 2, voteRequired: false, icon: '⚓',
  },
  fog: {
    id: 'fog', kind: 'curse', name: 'Fog', desc: 'Enemy only sees 220px around them this turn',
    cost: 12, cooldownTurns: 3, voteRequired: true, icon: '☁',
  },
};
export const ABILITY_IDS = Object.keys(ABILITIES) as AbilityId[];

/** AP removed by AP Drain, in whole AP. */
export const DRAIN_AMOUNT = 2;
export const DOUBLE_SHOT_CHARGES = 3;
export const SHIELD_CHARGES = 2;
