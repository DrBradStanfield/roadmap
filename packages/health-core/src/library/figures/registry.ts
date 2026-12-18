import type { LibraryFigure } from '../reading';
import type { Scene } from './scene';
import { bloodPressure } from './blood-pressure';
import { waistHeight } from './waist-height';

export const scenes = new Map<LibraryFigure, Scene>([['waistHeight', waistHeight], ['bloodPressureCuff', bloodPressure]]);
