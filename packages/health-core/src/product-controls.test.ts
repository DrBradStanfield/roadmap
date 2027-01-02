import { expect, it } from 'vitest';
import { SOURCES_ONLY, WHY_THIS_SUGGESTION } from './plan-card-words';
import { UPLOAD_TEXT } from './upload-text';
import { PRODUCT_LINK_HOSTS, productLinkAllowed } from './us-products';

it('US-83 AC5: Android reads the phone controls and checks the original purchase address', async () => {
  const hosts = PRODUCT_LINK_HOSTS.android.map(host => host.split('.').join('[.]')).join('|');
  const address = `https://(?:www[.])?(?:${hosts})(?:[/?#][^\\s\\\\]*)?`;
  const allowed = new RegExp(`^${address}$`, 'i');
  for (const host of PRODUCT_LINK_HOSTS.web) {
    for (const authority of [host, 'www.' + host, host + ':443', 'a@' + host, host + '.invalid', host.replace('.', '%2e')]) {
      const url = 'https://' + authority + '/?a=b';
      expect(allowed.test(url)).toBe(productLinkAllowed(url, 'android'));
    }
  }
  const words = { close: UPLOAD_TEXT.close, sources: SOURCES_ONLY, why: WHY_THIS_SUGGESTION, address };
  await expect(JSON.stringify(words, null, 2) + '\n').toMatchFileSnapshot('./__fixtures__/product-controls.json');
});
