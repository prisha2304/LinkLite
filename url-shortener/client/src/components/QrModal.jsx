import { useLinks } from '../hooks/useLinks';

export default function QrModal() {
  const { qrModal, closeQrModal } = useLinks();

  if (!qrModal.open) return null;

  const handleDownload = () => {
    if (!qrModal.qrDataUrl) return;
    const a = document.createElement('a');
    a.href = qrModal.qrDataUrl;
    a.download = `linklite-${qrModal.code}-qr.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-box text-center">
        <h3 className="modal-title">QR Code</h3>
        <p className="modal-subtitle">Scan to visit: {qrModal.shortUrl}</p>

        {qrModal.loading && <p className="text-muted">Generating QR Code...</p>}
        {qrModal.error && (
          <div className="alert-box alert-error">{qrModal.error}</div>
        )}

        {qrModal.qrDataUrl && (
          <div className="qr-preview-wrapper">
            <img src={qrModal.qrDataUrl} alt="QR Code" className="qr-img" />
          </div>
        )}

        <div className="modal-actions justify-center">
          {qrModal.qrDataUrl && (
            <button
              type="button"
              onClick={handleDownload}
              className="btn btn-primary"
            >
              Download QR Image
            </button>
          )}
          <button
            type="button"
            onClick={closeQrModal}
            className="btn btn-secondary"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
