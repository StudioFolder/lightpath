# Air study

Standalone study for more natural colours in the glow of the air, on Lightpath's own globe and camera. The new colours are in the app, in `src/utils/air.js`, with colour at 1× and seasons, morning and evening at 2×. Three glows could be compared:

- **New colours** (`colours.js`): the glow drawn as it is now, with other colours. This is the one to decide on.
- **As it is now** (`src/utils/air.js`). Built again, this shows the new colours too: the glow of before is only in the built file of 30 December, `archive/air-prototype-2-colours.html`.
- **Scattered** (`air.js`): the first study, which works the light out from what air, haze and ozone do to it. Kept to compare; its rendering was not chosen.

    node prototypes/air/build.js     # writes archive/air-prototype-2-colours.html (not in git)

## New colours

`colours.js` is `src/utils/air.js` with a different list of colours and nothing else changed: the same layer of air, the same steps, the same brightness. It is used the same way, so it can take its place as it is.

The colours of now are close to those of the flight paths: yellow, orange, crimson, violet. The new ones are those the scattered study arrives at:

- Blue by day, paler as the sun goes down. Unchanged.
- A pale gold, then orange, where the sun sets: sunlight that has lost its blue on a long way through the air. Paler than now.
- A dim red just after: the last light, which has come all its way through the air.
- Then blue again, the blue of twilight, where now there are crimson and violet. Air that is no longer in the sun is lit by the sky above it, and ozone takes the orange out of that light.

Two things change them a little:

- **Morning and evening.** Morning air is cooler and cleaner: sunrise is rosier, sunset more orange. Evening is where the sun is in the west.
- **Summer and winter.** There is more haze in summer, so all the colours are paler by a quarter at midsummer, and purer by a quarter at midwinter. It counts in full from 45° of latitude and not at all in the tropics.

## Decided

- Colour 1×, seasons, morning and evening 2×: twice the differences first proposed, so that they can be told apart. In `src/utils/air.js` they are fixed numbers; here the two sliders are still free.

## Good to know

- At 2× the differences are larger than in the sky. "More haze in summer" comes from Corfidi (see Sources in the study) and holds for land in the middle latitudes. Rosier mornings are not in that source: a convention more than an observation.
- Near the poles in summer the sun sets in the north, so it is neither morning nor evening there, and the colours are the ones in between.
- The moonlit air is as it is now.
- The lakes switch is still here, though lakes in the colour of the sea are in the app since v1.1.2.
