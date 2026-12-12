// Where everything is. Metres; the barn's loft window is at the origin's X and
// the player looks down -Z. Ground is flat (y = 0).

export const BARN = {
  width: 12, // x
  depth: 16, // z (front gable wall at z = 0, back wall at z = depth)
  eave: 5.4,
  ridge: 8.6,
  loftFloor: 3.4,
  window: { x0: -1.0, x1: 1.0, y0: 4.0, y1: 5.55 },
};

// Player eye when settled behind the rifle on a bale, a pace back from the window.
export const EYE = { x: 0, y: 4.6, z: 1.3 };

export const ROAD_Z = -500; // centre line of the road, runs along X
export const ROAD_HALF_WIDTH = 3.2;

// Track from the road to the supply yard.
export const TRACK = { x: -62, z0: ROAD_Z, z1: -690, halfWidth: 2.2 };

export const YARD = { x0: -100, x1: -20, z0: -735, z1: -690 };
export const SHED = { x: -78, z: -722, w: 10, d: 7, h: 3.6 };

export const FENCE_Z = -300;
export const SENTRY_POST = { x: 18, z: -302 }; // by the fence gate at 300 m
export const ROADBLOCK = { x: 34, z: -497 }; // concrete barriers on the road at 500 m

// Truck route: in from the far left along the road, up the track into the yard.
export const TRUCK_ROUTE = [
  [-950, ROAD_Z + 1.6],
  [-160, ROAD_Z + 1.6],
  [-80, ROAD_Z + 1.4],
  [-64, ROAD_Z - 12],
  [-62, -560],
  [-61, -640],
  [-58, -684],
];
export const TRUCK_STOP = { x: -55, z: -700, heading: 0 };

// Spots the soldiers unload crates to, inside the yard by the shed.
export const STACK_SPOTS = [
  [-70, -715], [-68.5, -716.5], [-71.5, -716.8], [-67, -714.2],
];

export const FRONT_Z = -1700; // the distant fighting
