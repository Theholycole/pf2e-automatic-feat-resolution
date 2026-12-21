# PF2e Automatic Feat Resolution

The `pf2e-automatic-feat-resolution` Foundry module: automation for the player options PF2e and the rest of the suite don't automate yet. That covers class, ancestry, skill and general feats, backgrounds, heritages and the actions they grant, Teams+ content included. A feat is compiled with the character's own DCs, level and attribute modifiers into the plans **PF2e Resolution Core** resolves, and can use **PF2e Automatic Ability Resolution**'s optional confirmation cards, in live play and the PF2e Combat Simulator.

## Install

In Foundry go to **Add-on Modules → Install Module**, paste this manifest URL and click **Install**:

```
https://github.com/Theholycole/pf2e-automatic-feat-resolution/releases/latest/download/module.json
```

Only **PF2e Resolution Core** is required. Feat handles passive rules, grants, skill actions, reaction offers, reminders, feat effects and resource recovery itself. PF2e still posts the original action when an optional card provider is absent.

- **Ability Resolution** adds confirmation cards for saves, checks, healing, linked effects and Strike activities.
- **Item Resolution** adds movement and reroll cards, even without Ability.
- **Spell Resolution** handles supported spell-like feats.

Foundry 14 and the PF2e system 8.5 or later. MIT licensed (see [LICENSE](LICENSE)); the Pathfinder rules text it reads comes from the PF2e system under Paizo's ORC license.

## Status (2026-10-30)

See [docs/feats.md](docs/feats.md).

- **Saves against the character's own DC:** a feat's save written against a statistic (class DC, spell DC, the higher of the two, a tradition's, a skill's) gets the character's number, and its damage scaled by level or an attribute gets the character's dice. The card aims at the targets the player had when using the feat.
- **Strike feats:** "Stride twice, then make a melee Strike. If it hits, …" becomes a Strike activity. The player uses the feat, then rolls the Strike from the sheet, and when it hits the card offers its results. What the reader doesn't read goes to the GM as notes on the card.
- Anything else stays PF2e's for now.

## Setup note

A player character with no player owner (a GM-run PC) is on the foes' side to PF2e unless its sheet's Alliance is set to "Party". The
reaction prompts and reminders read sides the way PF2e does, so set it for such characters.

## Development

Place Core beside this checkout as `pf2e-resolution-core`. Run `node --test test/standalone.test.js` for the isolated checks. The full integration suite also uses Ability and Item as siblings.
