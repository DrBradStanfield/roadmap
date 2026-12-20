// The reference library's doors (US-77): static pages, the same for every reader. None takes
// a record or any value of the reader's: the index and each page come from health-core's
// library data as they are, in its fixed order, and a measure's "About" page is looked up by
// the measure's key alone, whatever its value.
import { checkArgs } from './contract';
import { libraryIndex, libraryPageOf, aboutPage, guideLink } from '../../packages/health-core/src/library/catalogue';
import { scenes } from '../../packages/health-core/src/library/figures/registry';
import { contrastWeight, minimumStroke, miterLimit, palette } from '../../packages/health-core/src/library/figures/palette';
import { validateScene } from '../../packages/health-core/src/library/figures/scene';
import { figureLabel, replayLabel } from '../../packages/health-core/src/library/figures/playback';

// The doors (entry.ts re-exports them).

/** The library's groups and each page's title and summary, in its fixed order, as JSON. */
export function libraryIndexJson(): string {
  checkArgs('libraryIndexJson', arguments);
  return JSON.stringify(libraryIndex());
}

/** One library page, whole, as JSON: `null` for an id the library does not hold. */
export function libraryPageJson(id: string): string {
  checkArgs('libraryPageJson', arguments);
  return JSON.stringify(libraryPageOf(id));
}

/** A measure's "About" page by the measure's key, `{id, title}` or `null`, as JSON: the same for every
 *  reader, whatever the value. */
export function aboutPageFor(metricKey: string): string {
  checkArgs('aboutPageFor', arguments);
  return JSON.stringify(aboutPage(metricKey));
}

/** The guide linked at a place and key (US-77 AC44), `{id, title, label}` or `null`, as JSON. Optional. */
export function guideLinkFor(place: string, key: string): string {
  checkArgs('guideLinkFor', arguments);
  return JSON.stringify(guideLink(place, key));
}

/** The registered scenes that pass validateScene, checked once when the engine loads: the door sends only these. */
export const sentScenes: ReadonlyMap<string, unknown> = new Map([...scenes].filter(([, scene]) => validateScene(scene)));

/** A library drawing as data (US-77 AC37): health-core's shared scene for the figure id with the colours it names,
 *  as JSON, or `null` for a figure with no shared scene. Optional. */
export function libraryFigureJson(id: string): string {
  checkArgs('libraryFigureJson', arguments);
  const scene = sentScenes.get(id);
  return JSON.stringify(scene ? { scene, palette, contrastWeight, minimumStroke, miterLimit, figureLabel, replayLabel } : null);
}
