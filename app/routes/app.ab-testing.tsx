import { missingAnswer, unconfirmed, writeAnswer } from '../lib/write-answer.server';
import type { LoaderFunctionArgs, ActionFunctionArgs } from "react-router";
import { data, useActionData, useLoaderData, useSubmit, useNavigation } from "react-router";
import { useEffect, useState } from "react";
import * as z from "../../packages/health-core/src/zod-classic";

import type { AdminApiContext } from "../shopify.server";
import { authenticateAdmin, authenticateOwnerAdmin } from "../lib/admin-shop.server";
import { safeErrorFields } from "../lib/safe-error-fields.server";
import { zod3Message } from "../../packages/health-core/src/zod-message";
import {
  getABTests,
  getActiveABTests,
  getABTestById,
  createABTest,
  updateABTestStatus,
  getABTestResults,
  type ABTest,
  type ABVariant,
  type ABTestTarget,
  type ABTestStatus,
  type ABTestResults,
} from "../lib/supabase.server";
import { calculateSignificance } from "../lib/ab-stats";

const abVariantSchema = z.object({
  id: z.string().min(1).max(10),
  value: z.string().min(1).max(1000),
  weight: z.number().min(0).max(100),
});

const createTestSchema = z.object({
  name: z.string().min(1).max(200),
  target: z.enum(['heading', 'subheading', 'email-guest-helper']),
  variants: z.array(abVariantSchema).min(2).max(5),
});

async function getShopId(admin: AdminApiContext): Promise<string> {
  const result = await admin.graphql(`query { shop { id } }`);
  return (await result.json()).data.shop.id;
}

async function writeABMetafield(admin: AdminApiContext, shopId: string, tests: ABTest[]): Promise<boolean> {
  const result = await writeAnswer(admin.graphql(`
    mutation MetafieldsSet($metafields: [MetafieldsSetInput!]!) {
      metafieldsSet(metafields: $metafields) {
        metafields { id }
        userErrors { field message }
      }
    }
  `, {
    variables: {
      metafields: [{
        namespace: "health_roadmap",
        key: "ab_config",
        ownerId: shopId,
        type: "json",
        value: JSON.stringify(tests.map(t => ({
          testId: t.id,
          target: t.target,
          variants: t.variants,
        }))),
      }],
    },
  }));
  if (result.ok === false) return false;
  const body = await result.json().catch(missingAnswer);
  return !('errors' in body) && body.data?.metafieldsSet?.userErrors?.length === 0;
}

async function deleteABMetafield(admin: AdminApiContext, shopId: string): Promise<boolean> {
  const result = await writeAnswer(admin.graphql(`
    mutation metafieldsDelete($metafields: [MetafieldIdentifierInput!]!) {
      metafieldsDelete(metafields: $metafields) {
        deletedMetafields { ownerId namespace key }
        userErrors { field message }
      }
    }
  `, {
    variables: {
      metafields: [{ ownerId: shopId, namespace: "health_roadmap", key: "ab_config" }],
    },
  }));
  if (result.ok === false) return false;
  const body = await result.json().catch(missingAnswer);
  return !('errors' in body) && body.data?.metafieldsDelete?.userErrors?.length === 0;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticateOwnerAdmin(request);

  try {
    const tests = await getABTests();
    const resultsMap: Record<string, ABTestResults> = {};
    const testsWithEvents = tests.filter(t => t.status !== 'draft');
    const resultPromises = testsWithEvents.map(async (t) => {
      const r = await getABTestResults(t);
      if (!r) throw new Error('Failed to load A/B results');
      resultsMap[t.id] = r;
    });
    await Promise.all(resultPromises);
    return data({ tests, resultsMap, error: null });
  } catch (e) {
    console.error("AB testing dashboard error:", safeErrorFields(e));
    const resultsMap: Record<string, ABTestResults> = {};
    return data({ tests: [], resultsMap, error: "Failed to load A/B tests." });
  }
};

export const action = async ({ request }: ActionFunctionArgs) => {
  // Owner gate must run first because this route modifies the owner's shared experiments.
  await authenticateOwnerAdmin(request);
  const { admin } = await authenticateAdmin(request);
  const formData = await request.formData();
  const intent = formData.get('intent') as string;

  switch (intent) {
    case 'create': {
      let parsed;
      try {
        parsed = createTestSchema.parse({
          name: formData.get('name'),
          target: formData.get('target'),
          variants: JSON.parse(formData.get('variants') as string || '[]'),
        }, { error: zod3Message });
      } catch (e) {
        const msg = e instanceof z.ZodError ? e.issues[0]?.message : 'Invalid test data';
        return data({ success: false, error: msg });
      }
      const test = await createABTest(parsed.name, parsed.target, parsed.variants).catch(e => unconfirmed(e) ? 'unknown' as const : null);
      if (test === 'unknown') return data({ intent, success: false, error: 'The test may have been created. Check the list before trying again.' });
      return data({ intent, success: !!test, error: test ? null : 'Failed to create test' });
    }

    case 'activate':
    case 'pause':
    case 'complete': {
      const testId = formData.get('testId') as string;
      if (!testId) return data({ success: false, error: 'Missing testId' });
      const status: ABTestStatus = intent === 'activate' ? 'active' : intent === 'complete' ? 'completed' : 'paused';
      if (status === 'active') {
        const [test, activeTests] = await Promise.all([
          getABTestById(testId),
          getActiveABTests(),
        ]).catch(() => [null, null] as const);
        if (!activeTests) return data({ success: false, error: 'Failed to load A/B tests.' });
        if (!test) return data({ success: false, error: 'Test not found' });
        const conflict = activeTests.find(t => t.target === test.target && t.id !== testId);
        if (conflict) {
          return data({ success: false, error: `"${conflict.name}" already targets ${test.target}. Pause it first.` });
        }
      }

      const updated = await updateABTestStatus(testId, status).catch(e => unconfirmed(e) ? 'unknown' : false);
      if (updated === 'unknown') return data({ success: false, error: 'The status may have changed. Check the list before trying again.' });
      if (!updated) return data({ success: false, error: 'Failed to update test status.' });

      const metafieldError = 'Status saved. Could not update the storefront.';
      try {
        const allActive = await getActiveABTests();
        const shopId = await getShopId(admin);
        const published = allActive.length
          ? await writeABMetafield(admin, shopId, allActive)
          : await deleteABMetafield(admin, shopId);
        if (published) return data({ success: true, error: null });
      } catch (error) {
        if (unconfirmed(error)) return data({ success: false, error: 'Status saved. The storefront may have changed. Check the list before trying again.' });
      }
      return data({ success: false, error: metafieldError });
    }

    default:
      return data({ success: false, error: 'Unknown intent' });
  }
};

function statusTone(status: string): "info" | "success" | "warning" | "critical" | undefined {
  switch (status) {
    case 'active': return 'success';
    case 'paused': return 'warning';
    case 'completed': return 'info';
    default: return undefined;
  }
}

function TestResultsCard({ test, results, onAction, isSubmitting }: {
  test: ABTest;
  results?: ABTestResults;
  onAction: (testId: string, intent: string) => void;
  isSubmitting: boolean;
}) {
  let significance: ReturnType<typeof calculateSignificance> | null = null;
  if (results && results.variantResults.length >= 2) {
    const a = results.variantResults[0];
    const b = results.variantResults[1];
    significance = calculateSignificance(a.impressions, a.conversions, b.impressions, b.conversions);
  }

  return (
    <s-section>
      <s-stack gap="base">
        <s-stack direction="inline" justifyContent="space-between">
          <s-stack direction="inline" gap="small" alignItems="center">
            <s-heading>{test.name}</s-heading>
            <s-badge>{test.target}</s-badge>
            <s-badge tone={statusTone(test.status)}>{test.status}</s-badge>
          </s-stack>
          <s-stack direction="inline" gap="small">
            {test.status === 'active' && (
              <>
                <s-button onClick={() => onAction(test.id, 'pause')} disabled={isSubmitting}>Pause</s-button>
                <s-button onClick={() => onAction(test.id, 'complete')} disabled={isSubmitting}>Complete</s-button>
              </>
            )}
            {test.status === 'draft' && (
              <s-button onClick={() => onAction(test.id, 'activate')} disabled={isSubmitting}>Activate</s-button>
            )}
            {test.status === 'paused' && (
              <s-button onClick={() => onAction(test.id, 'activate')} disabled={isSubmitting}>Resume</s-button>
            )}
          </s-stack>
        </s-stack>

        {test.variants.map((variant) => {
          const vr = results?.variantResults.find(r => r.variantId === variant.id);
          const rate = vr && vr.impressions > 0 ? ((vr.conversions / vr.impressions) * 100).toFixed(2) : '0.00';
          return (
            <s-box key={variant.id} padding="base" background="subdued" borderRadius="base">
              <s-stack gap="small">
                <s-stack direction="inline" justifyContent="space-between">
                  <s-heading>Variant {variant.id.toUpperCase()}</s-heading>
                  {vr && <s-badge>{rate}% conversion</s-badge>}
                </s-stack>
                <s-text color="subdued">
                  &ldquo;{variant.value}&rdquo;
                </s-text>
                {vr && (
                  <s-stack direction="inline" gap="base">
                    <s-text>{vr.impressions} impressions</s-text>
                    <s-text>{vr.conversions} conversions</s-text>
                  </s-stack>
                )}
              </s-stack>
            </s-box>
          );
        })}

        {significance && (
          <s-banner tone={significance.pValue <= 0.05 ? 'success' : 'info'} heading={significance.confidence}>
            <s-paragraph>
              p-value: {significance.pValue.toFixed(4)}
              {significance.relativeImprovement !== 0 && (
                <> · Variant B is {significance.relativeImprovement > 0 ? '+' : ''}{significance.relativeImprovement.toFixed(1)}% vs A</>
              )}
            </s-paragraph>
          </s-banner>
        )}

        <s-text color="subdued">
          Created {new Date(test.created_at).toLocaleDateString()}
        </s-text>
      </s-stack>
    </s-section>
  );
}

function VariantField({ label, value, onChange, multiline }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  multiline: boolean;
}) {
  if (multiline) {
    return (
      <s-text-area
        label={label}
        value={value}
        rows={2}
        onInput={(e) => onChange(e.currentTarget.value)}
        autocomplete="off"
      />
    );
  }
  return (
    <s-text-field
      label={label}
      value={value}
      onInput={(e) => onChange(e.currentTarget.value)}
      autocomplete="off"
    />
  );
}

export default function ABTesting() {
  const { tests, resultsMap, error } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const actionError = result?.error;
  const submit = useSubmit();
  const navigation = useNavigation();
  const isSubmitting = navigation.state === 'submitting';

  const [showCreate, setShowCreate] = useState(false);
  const [testName, setTestName] = useState('');
  const [testTarget, setTestTarget] = useState<ABTestTarget>('heading');
  const [variantAValue, setVariantAValue] = useState('');
  const [variantBValue, setVariantBValue] = useState('');

  useEffect(() => {
    if (!result?.success || !('intent' in result) || result.intent !== 'create') return;
    setShowCreate(false);
    setTestName('');
    setVariantAValue('');
    setVariantBValue('');
  }, [result]);

  const targetLabels: Record<ABTestTarget, string> = { heading: 'Heading', subheading: 'Subheading', 'email-guest-helper': 'Email Helper Text' };
  const targetLabel = targetLabels[testTarget];

  const handleCreate = () => {
    const variants: ABVariant[] = [
      { id: 'a', value: variantAValue.trim(), weight: 50 },
      { id: 'b', value: variantBValue.trim(), weight: 50 },
    ];
    const formData = new FormData();
    formData.set('intent', 'create');
    formData.set('name', testName);
    formData.set('target', testTarget);
    formData.set('variants', JSON.stringify(variants));
    submit(formData, { method: 'post' });
  };

  const handleAction = (testId: string, intent: string) => {
    const formData = new FormData();
    formData.set('intent', intent);
    formData.set('testId', testId);
    submit(formData, { method: 'post' });
  };

  return (
    <s-page heading="A/B Tests">
      <s-stack gap="large">
        {actionError && <s-banner tone="critical">{actionError}</s-banner>}
        {error && <s-section><s-text tone="critical">{error}</s-text></s-section>}
        <s-section>
          <s-stack gap="base">
            <s-stack direction="inline" justifyContent="space-between">
              <s-heading>Create Test</s-heading>
              <s-button variant="primary" onClick={() => setShowCreate(!showCreate)}>
                {showCreate ? 'Cancel' : 'New Test'}
              </s-button>
            </s-stack>

            {showCreate && (
              <s-stack gap="base">
                <s-divider />
                <s-text-field
                  label="Test Name"
                  value={testName}
                  onInput={(e) => setTestName(e.currentTarget.value)}
                  autocomplete="off"
                />
                <s-stack direction="inline" gap="small" alignItems="center">
                  <s-text>Element to test:</s-text>
                  <s-button variant={testTarget === 'heading' ? 'primary' : undefined} onClick={() => setTestTarget('heading')}>Heading</s-button>
                  <s-button variant={testTarget === 'subheading' ? 'primary' : undefined} onClick={() => setTestTarget('subheading')}>Subheading</s-button>
                  <s-button variant={testTarget === 'email-guest-helper' ? 'primary' : undefined} onClick={() => setTestTarget('email-guest-helper')}>Email Helper</s-button>
                </s-stack>
                <VariantField
                  label={`Variant A ${targetLabel}`}
                  value={variantAValue}
                  onChange={setVariantAValue}
                  multiline={testTarget !== 'heading'}
                />
                <VariantField
                  label={`Variant B ${targetLabel}`}
                  value={variantBValue}
                  onChange={setVariantBValue}
                  multiline={testTarget !== 'heading'}
                />
                <s-button variant="primary" onClick={handleCreate} disabled={!testName.trim() || !variantAValue.trim() || !variantBValue.trim() || isSubmitting}>
                  Create Test
                </s-button>
              </s-stack>
            )}
          </s-stack>
        </s-section>

        {tests.map((test: ABTest) => (
          <TestResultsCard
            key={test.id}
            test={test}
            results={resultsMap[test.id]}
            onAction={handleAction}
            isSubmitting={isSubmitting}
          />
        ))}

        {!error && tests.length === 0 && (
          <s-section>
            <s-text color="subdued">No tests yet. Create one above.</s-text>
          </s-section>
        )}
      </s-stack>
    </s-page>
  );
}
