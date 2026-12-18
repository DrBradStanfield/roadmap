import type { ReadingSection } from '@roadmap/health-core/library/reading';
import { scenes } from '@roadmap/health-core/library/figures/registry';
import { FigureStage } from './FigureStage';
import { ReadingText } from './ReadingText';

export function ReadingBlocks({ sections }: { sections: readonly ReadingSection[] }) {
  return <ReadingText sections={sections} draw={id => {
    const scene = scenes.get(id);
    return scene && <FigureStage key={id} scene={scene}/>;
  }}/>;
}
