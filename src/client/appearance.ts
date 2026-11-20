import type { Appearance } from '../shared/character';

const HAIR_COMPONENT = 2;

// Same mapping as the server's applyAppearance, through the client-side ped API.
// Used only for the creator preview: changes made here are visible to this client alone.
export function applyAppearance(ped: PlayerMp, a: Appearance): void {
  ped.setHeadBlendData(
    a.mother,
    a.father,
    0,
    a.mother,
    a.father,
    0,
    a.similarity / 100,
    a.skinTone / 100,
    0,
    false,
  );
  ped.setComponentVariation(HAIR_COMPONENT, a.hair, 0, 0);
  ped.setHairColor(a.hairColor, a.hairColor);
  ped.setEyeColor(a.eyeColor);
}
