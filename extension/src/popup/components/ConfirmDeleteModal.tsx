interface ConfirmDeleteModalProps {
  open: boolean;
  itemName: string;
  description?: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}

export function ConfirmDeleteModal({
  open,
  itemName,
  description = "This item will be permanently removed from your vault.",
  busy = false,
  onCancel,
  onConfirm,
}: ConfirmDeleteModalProps) {
  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Confirm delete"
      onClick={() => {
        if (!busy) onCancel();
      }}
    >
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div style={{ fontWeight: 600, fontSize: 15 }}>
          Delete &ldquo;{itemName || "Untitled"}&rdquo;?
        </div>
        <div className="muted" style={{ fontSize: 12.5, lineHeight: 1.45 }}>
          {description}
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-danger btn-sm"
            disabled={busy}
            onClick={() => void onConfirm()}
          >
            {busy ? "Deleting..." : "Delete"}
          </button>
        </div>
      </div>
    </div>
  );
}
