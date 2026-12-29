// Every reader sees the same pages. Never pass a record or a reader's measurement.
import { checkArgs } from './contract';
import { libraryIndex, libraryPageOf, aboutPage, guideLink } from '../../packages/health-core/src/library/catalogue';
import { scenes } from '../../packages/health-core/src/library/figures/registry';
import { contrastWeight, minimumStroke, miterLimit, palette } from '../../packages/health-core/src/library/figures/palette';
import { validateScene } from '../../packages/health-core/src/library/figures/scene';
import { figureLabel, replayLabel, pauseLabel } from '../../packages/health-core/src/library/figures/playback';

export function libraryIndexJson(): string {
  checkArgs('libraryIndexJson', arguments);
  return JSON.stringify(libraryIndex());
}

/** JSON null for an unknown id. */
export function libraryPageJson(id: string): string {
  checkArgs('libraryPageJson', arguments);
  return JSON.stringify(libraryPageOf(id));
}

/** JSON `{id, title}` or `null`. */
export function aboutPageFor(metricKey: string): string {
  checkArgs('aboutPageFor', arguments);
  return JSON.stringify(aboutPage(metricKey));
}

/** JSON `{id, title, label}` or `null`. */
export function guideLinkFor(place: string, key: string): string {
  checkArgs('guideLinkFor', arguments);
  return JSON.stringify(guideLink(place, key));
}

export const sentScenes: ReadonlyMap<string, unknown> = new Map([...scenes].filter(([, scene]) => validateScene(scene)));

/** JSON null if the figure has no validated shared scene. */
export function libraryFigureJson(id: string): string {
  checkArgs('libraryFigureJson', arguments);
  const scene = sentScenes.get(id);
  return JSON.stringify(scene ? { scene, palette, contrastWeight, minimumStroke, miterLimit, figureLabel, replayLabel, pauseLabel } : null);
}
