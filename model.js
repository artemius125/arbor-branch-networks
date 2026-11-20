// Public entry point; shape examples live separately in examples/.
export * from './core/network.js';
export * from './core/sampling.js';
export {buildImplicitMesh} from './implicit-mesh.js';
export {writeBinarySTL} from './core/stl.js';

export {generateNetwork} from './core/network-shared-tips.js';

export {preparePrintableModel} from './core/printable-model.js';
export {contactPlane,deriveContactClips} from './core/contact-planes.js';
export {smoothNetworkPaths} from './core/organic-paths.js';
export {varyBranchPaths, weaveBranchPaths, packBranchPaths} from './core/branch-weave.js';
export {connectFootprint, makeRisingArch} from './core/branch-footprint.js';
export {growBranchNetwork} from './core/branch-growth.js';
