import test from 'node:test';
import assert from 'node:assert/strict';
import { createQuota } from '../src/quota.mjs';

test('rejects uploads over maxUploadBytes', () => {
  const q = createQuota({ maxUploadBytes: 10, maxDownloadBytes: 10 });
  q.recordUpload(10);
  assert.equal(q.usage.uploadBytes, 10);
  assert.throws(() => q.recordUpload(1), (e) => e.code === 'UPLOAD_QUOTA_EXCEEDED');
  assert.equal(q.usage.uploadBytes, 10);
});

test('rejects downloads over maxDownloadBytes', () => {
  const q = createQuota({ maxUploadBytes: 10, maxDownloadBytes: 10 });
  q.recordDownload(9);
  assert.equal(q.usage.downloadBytes, 9);
  assert.throws(() => q.recordDownload(2), (e) => e.code === 'DOWNLOAD_QUOTA_EXCEEDED');
  assert.equal(q.usage.downloadBytes, 9);
  q.recordUpload(1);
  assert.equal(q.usage.uploadBytes, 1);
});
