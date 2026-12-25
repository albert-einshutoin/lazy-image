const assert = require('node:assert/strict');
const { compileArtifactPlan } = require('../../lib/artifact-policy');
const packageApi = require('../../index');

assert.equal(packageApi.compileArtifactPlan, compileArtifactPlan);

const SOURCE = Object.freeze({
  sha256: 'a'.repeat(64),
  bytes: 1024,
  format: 'jpeg',
  width: 2000,
  height: 1200,
  hasAlpha: false,
  isAnimated: false,
  orientationKnown: true,
  orientation: null,
});
const COMPILER_FINGERPRINT = 'b'.repeat(64);

function assertPolicyError(run, message) {
  assert.throws(run, (error) => {
    assert.equal(error.code, 'LAZY_IMAGE_USER_ERROR');
    assert.equal(error.errorCode, 'E400');
    assert.equal(error.errorCategory, 'UserError');
    assert.equal(typeof error.recoveryHint, 'string');
    assert.match(error.message, message);
    return true;
  });
}

const plan = compileArtifactPlan(SOURCE, {}, COMPILER_FINGERPRINT);
assert.deepEqual(plan.policy, {
  preset: 'publicUpload',
  widths: [320, 640, 1280],
  formats: ['webp'],
  budgets: [],
  placeholder: true,
});
assert.deepEqual(plan.artifacts.map(({ id }) => id), ['320/webp', '640/webp', '1280/webp']);
assert.equal(plan.delivery.srcsets[0].value, 'image-320.webp 320w, image-640.webp 640w, image-1280.webp 1280w');
assert.equal(plan.placeholder.path, 'placeholder.webp');
assert(Object.isFrozen(plan));
assert(Object.isFrozen(plan.policy.widths));

const input = {
  preset: 'publicUpload',
  widths: [1280, 320, 320, 768],
  formats: ['avif', 'jpeg', 'webp'],
  budgets: [{ width: 768, format: 'webp', maxBytes: 50_000 }],
  placeholder: false,
};
const originalInput = structuredClone(input);
const canonical = compileArtifactPlan(SOURCE, input, COMPILER_FINGERPRINT);
assert.deepEqual(input, originalInput);
assert.deepEqual(canonical.policy.widths, [320, 768, 1280]);
assert.deepEqual(canonical.policy.formats, ['jpeg', 'webp', 'avif']);
assert.deepEqual(canonical.artifacts.map(({ id }) => id), [
  '320/jpeg', '768/jpeg', '1280/jpeg',
  '320/webp', '768/webp', '1280/webp',
  '320/avif', '768/avif', '1280/avif',
]);
assert.equal(canonical.artifacts.find(({ id }) => id === '768/webp').targetBytes, 50_000);
assert.equal(canonical.placeholder, null);

const budgetPolicy = { widths: [320], formats: ['jpeg'], placeholder: false,
  budgets: [{ width: 320, format: 'jpeg', maxBytes: 50_000 }] };
const defaultBudgetPlan = compileArtifactPlan(SOURCE, budgetPolicy, COMPILER_FINGERPRINT);
// These digests were captured from the pre-option policy contract with the same source/build identity.
assert.equal(defaultBudgetPlan.policyFingerprint, '1291078ff615ec76960b5db34ff1f18157d3c9557413e49e38ac8489f4103e04');
assert.equal(defaultBudgetPlan.cacheKey, '06b6ac2ac7abb7749acbf836d5e5c654551ee1cfb415a03bee67d6dc8c8e4503');
const cappedPlans = [30, 60, 90, 99, 100].map(maxQuality => compileArtifactPlan(SOURCE, {
  ...budgetPolicy, budgets: [{ ...budgetPolicy.budgets[0], maxQuality }],
}, COMPILER_FINGERPRINT));
for (const [index, maxQuality] of [30, 60, 90, 99, 100].entries()) {
  const capped = cappedPlans[index];
  assert.equal(capped.policy.budgets[0].maxQuality ?? 100, maxQuality);
  assert.equal(capped.artifacts[0].maxQuality ?? 100, maxQuality);
  assert(Object.isFrozen(capped.policy.budgets[0]));
  assert(Object.isFrozen(capped.artifacts[0]));
}
assert.deepEqual(cappedPlans.at(-1), defaultBudgetPlan, 'omission and explicit 100 must retain the existing canonical plan');
assert.deepEqual(compileArtifactPlan(SOURCE, { ...budgetPolicy,
  budgets: [{ ...budgetPolicy.budgets[0], maxQuality: undefined }] }, COMPILER_FINGERPRINT), defaultBudgetPlan);
assert.deepEqual(compileArtifactPlan(SOURCE, { ...budgetPolicy,
  budgets: [Object.assign(Object.create(null), budgetPolicy.budgets[0], { maxQuality: 60 })] }, COMPILER_FINGERPRINT), cappedPlans[1]);
assert.equal(new Set(cappedPlans.map(p => p.policyFingerprint)).size, 5);
assert.equal(new Set(cappedPlans.map(p => p.cacheKey)).size, 5);
assert.equal(plan.artifacts[0].quality, 80, 'budget-free defaults are unchanged');
assert.equal(plan.placeholder.quality, 20);
for (const maxQuality of [null, '90', 90.5, 29, 101, NaN, Infinity, true, {}, []]) {
  assertPolicyError(() => compileArtifactPlan(SOURCE, {
    ...budgetPolicy, budgets: [{ ...budgetPolicy.budgets[0], maxQuality }],
  }, COMPILER_FINGERPRINT), /maxQuality/);
}
const floorPlan = minQuality => compileArtifactPlan(SOURCE, {
  ...budgetPolicy, budgets: [{ ...budgetPolicy.budgets[0], minQuality, maxQuality: 60 }],
}, COMPILER_FINGERPRINT);
assert.deepEqual(floorPlan(30), cappedPlans[1]);
assert.equal(floorPlan(60).artifacts[0].minQuality, 60);
assert.notEqual(floorPlan(60).cacheKey, cappedPlans[1].cacheKey);
for (const floor of [null, 29, 61, 30.1, '50', Infinity]) {
  assertPolicyError(() => floorPlan(floor), /minQuality/);
}
for (const key of ['effort', 'maxAttempts', 'timeout', 'maxQualty']) {
  assertPolicyError(() => compileArtifactPlan(SOURCE, { ...budgetPolicy,
    budgets: [{ ...budgetPolicy.budgets[0], [key]: 60 }] }, COMPILER_FINGERPRINT), /unknown budget key/);
}
const qualityAccessor = { ...budgetPolicy.budgets[0] };
Object.defineProperty(qualityAccessor, 'maxQuality', { get() { throw Error('getter must not execute'); } });
assertPolicyError(() => compileArtifactPlan(SOURCE, { ...budgetPolicy, budgets: [qualityAccessor] }, COMPILER_FINGERPRINT), /own data property/);
Object.defineProperty(Object.prototype, 'maxQuality', { value: 90, configurable: true });
try {
  assertPolicyError(() => compileArtifactPlan(SOURCE, budgetPolicy, COMPILER_FINGERPRINT), /own data property/);
} finally {
  delete Object.prototype.maxQuality;
}
assertPolicyError(() => compileArtifactPlan(SOURCE, {
  ...budgetPolicy, budgets: [Object.assign(Object.create({ maxQuality: 90 }), budgetPolicy.budgets[0])],
}, COMPILER_FINGERPRINT), /plain object/);

const duplicateWidths = compileArtifactPlan(
  SOURCE,
  { widths: Array(9).fill(320) },
  COMPILER_FINGERPRINT,
);
assert.deepEqual(duplicateWidths.policy.widths, [320]);
const duplicateFormats = compileArtifactPlan(
  SOURCE,
  { formats: ['avif', 'jpeg', 'jpeg', 'webp'] },
  COMPILER_FINGERPRINT,
);
assert.deepEqual(duplicateFormats.policy.formats, ['jpeg', 'webp', 'avif']);

const withoutEnlargement = compileArtifactPlan(
  { ...SOURCE, width: 500, height: 300 },
  { widths: [1000] },
  COMPILER_FINGERPRINT,
);
assert.deepEqual(withoutEnlargement.policy.widths, [500]);

const rotated = compileArtifactPlan(
  { ...SOURCE, width: 1200, height: 800, orientation: 6 },
  { widths: [900] },
  COMPILER_FINGERPRINT,
);
assert.equal(rotated.source.displayWidth, 800);
assert.equal(rotated.source.displayHeight, 1200);
assert.deepEqual(rotated.policy.widths, [800]);
assert.equal(compileArtifactPlan({ ...SOURCE, format: 'jpg' }, {}, COMPILER_FINGERPRINT).source.detectedFormat, 'jpeg');

const same = compileArtifactPlan(SOURCE, {}, COMPILER_FINGERPRINT);
assert.deepEqual(same, plan);
assert.notEqual(
  compileArtifactPlan(SOURCE, { placeholder: false }, COMPILER_FINGERPRINT).cacheKey,
  plan.cacheKey,
);
assert.notEqual(compileArtifactPlan(SOURCE, {}, 'c'.repeat(64)).cacheKey, plan.cacheKey);
assert(!JSON.stringify(plan).includes(process.cwd()));

const invalidCases = [
  [{ widths: [15] }, /widths/],
  [{ widths: Array.from({ length: 9 }, (_, index) => index + 16) }, /at most 8/],
  [{ formats: ['png'] }, /formats/],
  [{ unknown: true }, /unknown policy key/],
  [{ budgets: [{ width: 999, format: 'webp', maxBytes: 1 }] }, /budget target/],
  [{ budgets: [
    { width: 320, format: 'webp', maxBytes: 1 },
    { width: 320, format: 'webp', maxBytes: 2 },
  ] }, /duplicate budget/],
  [{ budgets: [{ width: 320, format: 'webp', maxBytes: 32 * 1024 * 1024 + 1 }] }, /maxBytes/],
];
for (const [policy, message] of invalidCases) {
  assertPolicyError(() => compileArtifactPlan(SOURCE, policy, COMPILER_FINGERPRINT), message);
}

assertPolicyError(
  () => compileArtifactPlan({ ...SOURCE, hasAlpha: true }, { formats: ['jpeg'] }, COMPILER_FINGERPRINT),
  /alpha.*jpeg/i,
);
assertPolicyError(
  () => compileArtifactPlan({ ...SOURCE, isAnimated: true }, {}, COMPILER_FINGERPRINT),
  /animated/i,
);
assertPolicyError(
  () => compileArtifactPlan({ ...SOURCE, hasAlpha: undefined }, {}, COMPILER_FINGERPRINT),
  /hasAlpha/,
);
for (const [source, message] of [
  [{ ...SOURCE, isAnimated: undefined }, /isAnimated/],
  [{ ...SOURCE, orientationKnown: false }, /orientationKnown/],
  [{ ...SOURCE, orientation: undefined }, /source.orientation/],
  [{ ...SOURCE, sha256: 'invalid' }, /sha256/],
  [{ ...SOURCE, sha256: { toString: () => 'a'.repeat(64), toJSON: () => 'leak' } }, /sha256/],
  [{ ...SOURCE, bytes: 32 * 1024 * 1024 + 1 }, /source.bytes/],
  [{ ...SOURCE, format: 'avif' }, /source.format/],
  [{ ...SOURCE, width: 10_000, height: 10_000 }, /pixels/],
  [{ ...SOURCE, path: '/private/input.jpg' }, /unknown source key/],
]) {
  assertPolicyError(() => compileArtifactPlan(source, {}, COMPILER_FINGERPRINT), message);
}
assertPolicyError(
  () => compileArtifactPlan(SOURCE, {}, 'not-a-fingerprint'),
  /compilerFingerprint/,
);
assertPolicyError(
  () => compileArtifactPlan(SOURCE, { widths: [, 32] }, COMPILER_FINGERPRINT),
  /widths/,
);
assertPolicyError(
  () => compileArtifactPlan(SOURCE, { widths: Array(65).fill(320) }, COMPILER_FINGERPRINT),
  /at most 64 raw entries/,
);
assertPolicyError(
  () => compileArtifactPlan(SOURCE, { formats: Array(13).fill('webp') }, COMPILER_FINGERPRINT),
  /at most 12 raw entries/,
);
for (const [policy, message] of [
  [{ preset: null }, /policy\.preset/],
  [{ widths: null }, /widths/],
  [{ formats: null }, /formats/],
  [{ budgets: null }, /budgets/],
  [{ placeholder: null }, /placeholder/],
]) {
  assertPolicyError(() => compileArtifactPlan(SOURCE, policy, COMPILER_FINGERPRINT), message);
}
assertPolicyError(
  () => compileArtifactPlan(SOURCE, {}, { toString: () => 'b'.repeat(64), toJSON: () => 'leak' }),
  /compilerFingerprint/,
);

const inheritedSource = { ...SOURCE };
delete inheritedSource.hasAlpha;
Object.defineProperty(Object.prototype, 'hasAlpha', { value: false, configurable: true });
try {
  assertPolicyError(() => compileArtifactPlan(inheritedSource, {}, COMPILER_FINGERPRINT), /own data property/);
} finally {
  delete Object.prototype.hasAlpha;
}
const accessorSource = { ...SOURCE };
Object.defineProperty(accessorSource, 'format', { get: () => 'jpeg' });
assertPolicyError(() => compileArtifactPlan(accessorSource, {}, COMPILER_FINGERPRINT), /own data property/);
const accessorPolicy = {};
Object.defineProperty(accessorPolicy, 'widths', { get: () => [320] });
assertPolicyError(() => compileArtifactPlan(SOURCE, accessorPolicy, COMPILER_FINGERPRINT), /own data property/);
Object.defineProperty(Object.prototype, 'widths', { value: [320], configurable: true });
try {
  assertPolicyError(() => compileArtifactPlan(SOURCE, {}, COMPILER_FINGERPRINT), /own data property/);
} finally {
  delete Object.prototype.widths;
}
const accessorFormats = [];
Object.defineProperty(accessorFormats, '0', { get: () => 'webp' });
assertPolicyError(
  () => compileArtifactPlan(SOURCE, { formats: accessorFormats }, COMPILER_FINGERPRINT),
  /own data properties/,
);
const accessorBudget = {};
Object.defineProperty(accessorBudget, 'width', { get: () => 320 });
assertPolicyError(
  () => compileArtifactPlan(SOURCE, { budgets: [accessorBudget] }, COMPILER_FINGERPRINT),
  /own data property/,
);

console.log('artifact policy contract passed');

import('../../index.mjs')
  .then(({ compileArtifactPlan: esmCompileArtifactPlan }) => {
    assert.equal(esmCompileArtifactPlan, compileArtifactPlan);
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
