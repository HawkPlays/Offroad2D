// engine/gl-rigs.js — registry of the code-built rig bodies (truck JSON `look.model`). Each model is built from the rig-model kit
// (gl-rigkit.js) and exports a descriptor { name, parts, accessories, paint (default body hex), build(shape, opts),
// steps(shape, opts) (sliced geometry build), textures(S, paint, shape, masks), textureSteps(...) }. docs/renderer-gl-rigkit.md.
import { GOAT } from './gl-goat.js';
import { BUGGY } from './gl-buggy.js';
import { BOGGER } from './gl-bogger.js';
import { TRUGGY } from './gl-truggy.js';
import { FANGO } from './gl-fango.js';

export const RIG_MODELS = { goat: GOAT, buggy: BUGGY, bogger: BOGGER, truggy: TRUGGY, fango: FANGO };
/** The model descriptor for a truck's look.model, or null (placeholder body). */
export const rigModel = name => (name && RIG_MODELS[name]) || null;
