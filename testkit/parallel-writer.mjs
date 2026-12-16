// Usage: node parallel-writer.mjs <horusHome> <projectRoot> <filePath>
// Records one Write edit for filePath. Used to stress the store lock.
process.env.HORUS_HOME = process.argv[2];
const { recordEdits } = await import('../src/core/store.mjs');
recordEdits(process.argv[3], 'sess-1', [{ path: process.argv[4], action: 'write', patches: [] }]);
