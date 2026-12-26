function typedError(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

function checkBytes(n) {
  if (!Number.isSafeInteger(n) || n < 0) throw typedError('INVALID_QUOTA_BYTES', 'bytes must be a non-negative integer');
}

export function createQuota({ maxUploadBytes = Infinity, maxDownloadBytes = Infinity } = {}) {
  const usage = { uploadBytes: 0, downloadBytes: 0 };
  return {
    usage,
    recordUpload(n) {
      checkBytes(n);
      if (usage.uploadBytes + n > maxUploadBytes) {
        throw typedError('UPLOAD_QUOTA_EXCEEDED', `upload quota of ${maxUploadBytes} bytes exceeded`);
      }
      usage.uploadBytes += n;
      return usage;
    },
    recordDownload(n) {
      checkBytes(n);
      if (usage.downloadBytes + n > maxDownloadBytes) {
        throw typedError('DOWNLOAD_QUOTA_EXCEEDED', `download quota of ${maxDownloadBytes} bytes exceeded`);
      }
      usage.downloadBytes += n;
      return usage;
    },
  };
}
