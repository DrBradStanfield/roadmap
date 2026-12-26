import type { LibraryFigure } from '../reading';
import type { Scene } from './scene';
import { bloodPressure } from './blood-pressure';
import { waistHeight } from './waist-height';
import { waistMeasure } from './waist-measure';
import { apob } from './apob';
import { solubleFibre } from './soluble-fibre';
import { muscleProtein } from './protein';
import { colonFiber } from './fiber';
import { weeklyCardio } from './cardio';
import { chairStand } from './strength';

export const scenes = new Map<LibraryFigure, Scene>([
  ['waistMeasuring', waistMeasure], ['waistHeight', waistHeight], ['bloodPressureCuff', bloodPressure], ['apobParticles', apob],
  ['solubleFibre', solubleFibre],
  ['muscleProtein', muscleProtein],
  ['colonFiber', colonFiber],
  ['weeklyCardio', weeklyCardio],
  ['chairStand', chairStand],
]);
