// US-80 AC21, AC22: the iPhone's copy of the product link hosts equals health-core's, and the app bundles every photo
// the engine names (read from the Swift source and the asset catalog, as plan-card-words.test.ts reads PlanCardView.swift).
import { readCode } from '../../tests/source-code.mjs';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PRODUCT_LINK_HOSTS } from '../../packages/health-core/src/us-products';
import { CAPSULES, DRINK, OMEGA3, POWDER, SLEEP } from '../../packages/health-core/src/us-product-cards';

const swift = readCode(join(__dirname, '../HealthRoadmap/MyData/SupplementProductBody.swift'));
const IMAGES = [POWDER.image, CAPSULES.image, SLEEP.image, OMEGA3.image, DRINK.image];

describe('US-80 AC21: the iPhone opens a product link only on health-core\'s iPhone hosts', () => {
  it('the Swift list equals PRODUCT_LINK_HOSTS.ios, and the body opens a link only through it', () => {
    const hosts = /static let hosts = \[([^\]]*)\]/.exec(swift)?.[1];
    expect([...(hosts ?? '').matchAll(/"([^"]*)"/g)].map((m) => m[1])).toEqual([...PRODUCT_LINK_HOSTS.ios]);
    expect(swift).toContain('if let link = product.link, ProductLinks.allows(link.url)');
  });
});

describe('US-80 AC22: every photo is bundled on both clients, each under 120 KB', () => {
  it.each(IMAGES)('%s', (name) => {
    const stem = name.replace(/\.(png|jpg)$/, '');
    const ios = join(__dirname, `../HealthRoadmap/Assets.xcassets/${stem}.imageset/${name}`);
    const web = join(__dirname, `../../extensions/health-tool-widget/assets/${name}`);
    for (const path of [ios, web]) {
      expect(existsSync(path), path).toBe(true);
      expect(statSync(path).size, path).toBeLessThan(120 * 1024);
    }
    expect(readFileSync(ios)).toEqual(readFileSync(web));
    expect(JSON.parse(readFileSync(join(__dirname, `../HealthRoadmap/Assets.xcassets/${stem}.imageset/Contents.json`), 'utf8')).images[0].filename).toBe(name);
  });
});
