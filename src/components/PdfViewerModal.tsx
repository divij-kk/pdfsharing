// Renders only the iframe — the modal chrome (header, close button, nav,
// star) lives in ProductViewerModal, which is the only thing that renders
// this.
export default function PdfViewerModal({ title, url }: { title: string; url: string }) {
  return <iframe title={title} src={url} className="modal-iframe" />;
}
