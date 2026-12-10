// Metro for a pnpm monorepo. Expo's default config already detects the workspace root and
// follows pnpm's symlinks; this adds the shared package's sources to the watch list so
// `pnpm --filter @ims/shared dev` rebuilds are picked up while the app is running.
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);
config.watchFolders = [
  ...new Set([...(config.watchFolders ?? []), path.join(workspaceRoot, 'packages/shared')]),
];
config.resolver.nodeModulesPaths = [
  path.join(projectRoot, 'node_modules'),
  path.join(workspaceRoot, 'node_modules'),
];
config.resolver.unstable_enableSymlinks = true;

module.exports = config;
