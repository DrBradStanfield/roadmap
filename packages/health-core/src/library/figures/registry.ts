import type { LibraryFigure } from '../reading';
import type { Scene } from './scene';
import { waistHeight } from './waist-height';

export const scenes = new Map<LibraryFigure, Scene>([['waistHeight', waistHeight]]);
