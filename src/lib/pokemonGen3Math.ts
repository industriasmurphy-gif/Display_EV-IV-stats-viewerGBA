/**
 * Authentic Gen 3 (Pokémon Ruby AXVE/AXVS) Stat, Nature & Hidden Power Math
 */

export type StatKey = 'hp' | 'atk' | 'def' | 'spa' | 'spd' | 'spe';

export interface StatBlock {
  hp: number;
  atk: number;
  def: number;
  spa: number;
  spd: number;
  spe: number;
}

export interface NatureDef {
  id: number;
  nameEn: string;
  nameEs: string;
  up: Exclude<StatKey, 'hp'> | null;
  down: Exclude<StatKey, 'hp'> | null;
}

export interface SpeciesPreset {
  dexId: number;
  nameEn: string;
  nameEs: string;
  typesEn: [string, string?];
  typesEs: [string, string?];
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  baseStats: StatBlock;
  movesEn: string[];
  movesEs: string[];
  isEgg?: boolean;
}

export const STAT_KEYS: StatKey[] = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];

const EN_STAT_LABELS: Record<StatKey, string> = {
  hp: 'HP',
  atk: 'ATK',
  def: 'DEF',
  spa: 'SP.A',
  spd: 'SP.D',
  spe: 'SPD',
};

const ES_STAT_LABELS: Record<StatKey, string> = {
  hp: 'PS',
  atk: 'ATQ',
  def: 'DEF',
  spa: 'AT.E',
  spd: 'DF.E',
  spe: 'VEL',
};

export const STAT_LABELS: Record<'AXVE' | 'AXVS' | 'AXPE' | 'AXPS', Record<StatKey, string>> = {
  AXVE: EN_STAT_LABELS,
  AXVS: ES_STAT_LABELS,
  AXPE: EN_STAT_LABELS,
  AXPS: ES_STAT_LABELS,
};

export const GEN3_NATURES: NatureDef[] = [
  { id: 0, nameEn: 'Hardy', nameEs: 'Fuerte', up: null, down: null },
  { id: 1, nameEn: 'Lonely', nameEs: 'Huraña', up: 'atk', down: 'def' },
  { id: 2, nameEn: 'Brave', nameEs: 'Audaz', up: 'atk', down: 'spe' },
  { id: 3, nameEn: 'Adamant', nameEs: 'Firme', up: 'atk', down: 'spa' },
  { id: 4, nameEn: 'Naughty', nameEs: 'Pícara', up: 'atk', down: 'spd' },
  { id: 5, nameEn: 'Bold', nameEs: 'Osada', up: 'def', down: 'atk' },
  { id: 6, nameEn: 'Docile', nameEs: 'Dócil', up: null, down: null },
  { id: 7, nameEn: 'Relaxed', nameEs: 'Plácida', up: 'def', down: 'spe' },
  { id: 8, nameEn: 'Impish', nameEs: 'Agitada', up: 'def', down: 'spa' },
  { id: 9, nameEn: 'Lax', nameEs: 'Floja', up: 'def', down: 'spd' },
  { id: 10, nameEn: 'Timid', nameEs: 'Miedosa', up: 'spe', down: 'atk' },
  { id: 11, nameEn: 'Hasty', nameEs: 'Activa', up: 'spe', down: 'def' },
  { id: 12, nameEn: 'Serious', nameEs: 'Seria', up: null, down: null },
  { id: 13, nameEn: 'Jolly', nameEs: 'Alegre', up: 'spe', down: 'spa' },
  { id: 14, nameEn: 'Naive', nameEs: 'Ingenua', up: 'spe', down: 'spd' },
  { id: 15, nameEn: 'Modest', nameEs: 'Modesta', up: 'spa', down: 'atk' },
  { id: 16, nameEn: 'Mild', nameEs: 'Afable', up: 'spa', down: 'def' },
  { id: 17, nameEn: 'Quiet', nameEs: 'Mansa', up: 'spa', down: 'spe' },
  { id: 18, nameEn: 'Bashful', nameEs: 'Tímida', up: null, down: null },
  { id: 19, nameEn: 'Rash', nameEs: 'Alocada', up: 'spa', down: 'spd' },
  { id: 20, nameEn: 'Calm', nameEs: 'Serena', up: 'spd', down: 'atk' },
  { id: 21, nameEn: 'Gentle', nameEs: 'Amable', up: 'spd', down: 'def' },
  { id: 22, nameEn: 'Sassy', nameEs: 'Grosera', up: 'spd', down: 'spe' },
  { id: 23, nameEn: 'Careful', nameEs: 'Cauta', up: 'spd', down: 'spa' },
  { id: 24, nameEn: 'Quirky', nameEs: 'Rara', up: null, down: null },
];

export const HOENN_PRESETS: SpeciesPreset[] = [
  {
    dexId: 257,
    nameEn: 'BLAZIKEN',
    nameEs: 'BLAZIKEN',
    typesEn: ['FIRE', 'FIGHT'],
    typesEs: ['FUEGO', 'LUCHA'],
    primaryColor: '#D93B3B',
    secondaryColor: '#F5C451',
    accentColor: '#F2EDE4',
    baseStats: { hp: 80, atk: 120, def: 70, spa: 110, spd: 70, spe: 80 },
    movesEn: ['BLAZE KICK', 'SKY UPPERCUT', 'SLASH', 'BULK UP'],
    movesEs: ['PATADA ÍGNEA', 'GANCHO ALTO', 'CUCHILLADA', 'CORPULENCIA'],
  },
  {
    dexId: 260,
    nameEn: 'SWAMPERT',
    nameEs: 'SWAMPERT',
    typesEn: ['WATER', 'GROUND'],
    typesEs: ['AGUA', 'TIERRA'],
    primaryColor: '#3B7DD9',
    secondaryColor: '#E58A3C',
    accentColor: '#B8D4F0',
    baseStats: { hp: 100, atk: 110, def: 90, spa: 85, spd: 90, spe: 60 },
    movesEn: ['EARTHQUAKE', 'SURF', 'ICE BEAM', 'PROTECT'],
    movesEs: ['TERREMOTO', 'SURF', 'RAYO HIELO', 'PROTECCIÓN'],
  },
  {
    dexId: 254,
    nameEn: 'SCEPTILE',
    nameEs: 'SCEPTILE',
    typesEn: ['GRASS'],
    typesEs: ['PLANTA'],
    primaryColor: '#3AA35D',
    secondaryColor: '#D94343',
    accentColor: '#E5CF4B',
    baseStats: { hp: 70, atk: 85, def: 65, spa: 105, spd: 85, spe: 120 },
    movesEn: ['LEAF BLADE', 'DRAGON CLAW', 'LEECH SEED', 'SUBSTITUTE'],
    movesEs: ['HOJA AGUDA', 'GARRA DRAGÓN', 'DRENADORAS', 'SUSTITUTO'],
  },
  {
    dexId: 376,
    nameEn: 'METAGROSS',
    nameEs: 'METAGROSS',
    typesEn: ['STEEL', 'PSYCHIC'],
    typesEs: ['ACERO', 'PSÍQUICO'],
    primaryColor: '#4E7AA8',
    secondaryColor: '#D8E1EB',
    accentColor: '#D93848',
    baseStats: { hp: 80, atk: 135, def: 130, spa: 95, spd: 90, spe: 70 },
    movesEn: ['METEOR MASH', 'EARTHQUAKE', 'PSYCHIC', 'AGILITY'],
    movesEs: ['PUÑO METEORO', 'TERREMOTO', 'PSÍQUICO', 'AGILIDAD'],
  },
  {
    dexId: 373,
    nameEn: 'SALAMENCE',
    nameEs: 'SALAMENCE',
    typesEn: ['DRAGON', 'FLYING'],
    typesEs: ['DRAGÓN', 'VOLADOR'],
    primaryColor: '#3E82C4',
    secondaryColor: '#D94646',
    accentColor: '#D5DEE8',
    baseStats: { hp: 95, atk: 135, def: 80, spa: 110, spd: 80, spe: 100 },
    movesEn: ['DRAGON DANCE', 'AERIAL ACE', 'EARTHQUAKE', 'FLAMETHROWER'],
    movesEs: ['DANZA DRAGÓN', 'GOLPE AÉREO', 'TERREMOTO', 'LANZALLAMAS'],
  },
  {
    dexId: 0,
    nameEn: 'EGG',
    nameEs: 'HUEVO',
    typesEn: ['---'],
    typesEs: ['---'],
    primaryColor: '#EFE4C8',
    secondaryColor: '#75A868',
    accentColor: '#C5B89B',
    baseStats: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 },
    movesEn: ['---', '---', '---', '---'],
    movesEs: ['---', '---', '---', '---'],
    isEgg: true,
  },
];

const HP_TYPES_EN = [
  'FIGHTING', 'FLYING', 'POISON', 'GROUND', 'ROCK', 'BUG', 'GHOST', 'STEEL',
  'FIRE', 'WATER', 'GRASS', 'ELECTRIC', 'PSYCHIC', 'ICE', 'DRAGON', 'DARK',
];

const HP_TYPES_ES = [
  'LUCHA', 'VOLADOR', 'VENENO', 'TIERRA', 'ROCA', 'BICHO', 'FANTASMA', 'ACERO',
  'FUEGO', 'AGUA', 'PLANTA', 'ELÉCTRICO', 'PSÍQUICO', 'HIELO', 'DRAGÓN', 'SINIESTRO',
];

export const HP_TYPE_COLORS: string[] = [
  '#C03028', '#A890F0', '#A040A0', '#E0C068', '#B8A038', '#A8B820', '#705898', '#B8B8D0',
  '#F08030', '#6890F0', '#78C850', '#F8D030', '#F85888', '#98D8D8', '#7038F8', '#705848',
];

export function calculateGen3Stats(
  base: StatBlock,
  ivs: StatBlock,
  evs: StatBlock,
  level: number,
  nature: NatureDef
): StatBlock {
  const calcHp =
    Math.floor(((2 * base.hp + ivs.hp + Math.floor(evs.hp / 4)) * level) / 100) + level + 10;

  const calcOther = (key: Exclude<StatKey, 'hp'>) => {
    const raw =
      Math.floor(((2 * base[key] + ivs[key] + Math.floor(evs[key] / 4)) * level) / 100) + 5;
    if (nature.up === key) return Math.floor(raw * 1.1);
    if (nature.down === key) return Math.floor(raw * 0.9);
    return raw;
  };

  return {
    hp: calcHp,
    atk: calcOther('atk'),
    def: calcOther('def'),
    spa: calcOther('spa'),
    spd: calcOther('spd'),
    spe: calcOther('spe'),
  };
}

export function calculateGen3HiddenPower(ivs: StatBlock): {
  typeIndex: number;
  typeEn: string;
  typeEs: string;
  power: number;
  color: string;
} {
  // Exact Gen 3 bit order: HP, Atk, Def, Speed, SpA, SpD
  const typeBits =
    (ivs.hp & 1) |
    ((ivs.atk & 1) << 1) |
    ((ivs.def & 1) << 2) |
    ((ivs.spe & 1) << 3) |
    ((ivs.spa & 1) << 4) |
    ((ivs.spd & 1) << 5);

  const powerBits =
    ((ivs.hp >> 1) & 1) |
    (((ivs.atk >> 1) & 1) << 1) |
    (((ivs.def >> 1) & 1) << 2) |
    (((ivs.spe >> 1) & 1) << 3) |
    (((ivs.spa >> 1) & 1) << 4) |
    (((ivs.spd >> 1) & 1) << 5);

  const typeIndex = Math.floor((typeBits * 15) / 63);
  const power = Math.floor((powerBits * 40) / 63) + 30;

  return {
    typeIndex,
    typeEn: HP_TYPES_EN[typeIndex],
    typeEs: HP_TYPES_ES[typeIndex],
    power,
    color: HP_TYPE_COLORS[typeIndex],
  };
}
