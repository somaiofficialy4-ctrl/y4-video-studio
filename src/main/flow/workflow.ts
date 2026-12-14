import {
  flowOperations,
  type FlowWorkflow,
} from '../../flow-contracts.ts';

export function validateFlowWorkflow(
  value: unknown,
): FlowWorkflow | undefined {
  if (value === undefined) return undefined;

  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid Flow workflow.');
  }

  const input = value as Record<string, unknown>;
  const operation = input.operation;

  if (
    typeof operation !== 'string' ||
    !Object.hasOwn(flowOperations, operation)
  ) {
    throw new Error('Choose a supported Flow operation.');
  }

  const ids = input.sourceAssetIds;

  if (
    !Array.isArray(ids) ||
    ids.length > 3 ||
    ids.some(id =>
      typeof id !== 'string' ||
      !/^[a-zA-Z0-9-]{1,100}$/.test(id)
    ) ||
    new Set(ids).size !== ids.length
  ) {
    throw new Error('Choose valid, distinct source assets.');
  }

  const count = ids.length;

  const validCount =
    operation === 'generate' ? count === 0 :
    operation === 'first-last-frame' ? count === 2 :
    operation === 'ingredients' ? count >= 1 && count <= 3 :
    count === 1;

  if (!validCount) {
    throw new Error('Incorrect source asset count for this operation.');
  }

  if (
    input.sourceRightsConfirmed !== true ||
    input.browserCompatibilityConfirmed !== true
  ) {
    throw new Error('Confirm source rights and browser compatibility.');
  }

  if (input.outputCount !== 1) {
    throw new Error('Approve only one Flow output at a time.');
  }

  const credits = input.browserCredits;

  if (
    typeof credits !== 'number' ||
    !Number.isSafeInteger(credits) ||
    credits < 0 ||
    credits > 100
  ) {
    throw new Error('Enter a valid credit total from Flow.');
  }

  const upscaleResolution = input.upscaleResolution;

  if (operation === 'upscale') {
    if (upscaleResolution !== '720p' &&
        upscaleResolution !== '1080p') {
      throw new Error('Choose a supported upscale resolution.');
    }
  } else if (upscaleResolution !== undefined) {
    throw new Error('Upscale resolution is only valid for upscale.');
  }

  return {
    upscaleResolution: upscaleResolution as FlowWorkflow['upscaleResolution'],
    operation: operation as FlowWorkflow['operation'],
    sourceAssetIds: [...ids],
    sourceRightsConfirmed: true,
    browserCompatibilityConfirmed: true,
    outputCount: 1,
    browserCredits: credits,
  };
}
