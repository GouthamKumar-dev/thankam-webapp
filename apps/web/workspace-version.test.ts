import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  APP_VERSION_CODE,
  APP_VERSION_LABEL,
  APP_VERSION_NAME,
  resolveWorkspaceEnvironmentLabel,
} from './src/app/constants.ts';

test('Admin workspace exposes canonical v2.0 Heritage version metadata and environment resolver', () => {
  assert.equal(APP_VERSION_CODE, 'v2.0');
  assert.equal(APP_VERSION_NAME, 'Heritage');
  assert.equal(APP_VERSION_LABEL, 'v2.0 — Heritage');

  assert.equal(resolveWorkspaceEnvironmentLabel({ hostname: 'staging.thankamevents.in' }), 'Staging');
  assert.equal(resolveWorkspaceEnvironmentLabel({ hostname: 'localhost' }), 'Local');
  assert.equal(resolveWorkspaceEnvironmentLabel({ hostname: 'thankamevents.in' }), 'Production');
  assert.equal(
    resolveWorkspaceEnvironmentLabel({ configuredEnv: 'staging', hostname: 'thankamevents.in' }),
    'Staging',
  );
  assert.equal(resolveWorkspaceEnvironmentLabel({ mode: 'production' }), 'Production');
  assert.equal(resolveWorkspaceEnvironmentLabel({ mode: 'development' }), 'Local');
});
