import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Check, ImageUp, Trash2 } from "lucide-react";
import Avatar from "../Avatar";
import SaveIndicator from "../SaveIndicator";
import { ACCEPT_ATTR, AVATAR_COLORS, cropToSquare, deleteAvatarFile, uploadAvatar, validateAvatarFile } from "../../lib/avatar";
import { useSaveState } from "../../lib/hooks";
import { useProfile } from "../../lib/profile-context";

interface Preview {
  blob: Blob;
  url: string;
}

export default function AvatarEditor() {
  const { profile, update } = useProfile();
  const save = useSaveState();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [fileError, setFileError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  // Free the preview image when it's replaced or the editor closes.
  useEffect(() => {
    if (!preview) return;
    return () => URL.revokeObjectURL(preview.url);
  }, [preview]);

  if (!profile) return null;

  async function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow picking the same file again
    if (!file) return;
    const problem = validateAvatarFile(file);
    if (problem) {
      setFileError(problem);
      return;
    }
    setFileError("");
    try {
      const blob = await cropToSquare(file);
      setPreview({ blob, url: URL.createObjectURL(blob) });
    } catch {
      setFileError("We couldn't read that image. Try a different file.");
    }
  }

  async function savePhoto() {
    if (!preview) return;
    const ok = await save.run(async () => {
      const url = await uploadAvatar(preview.blob);
      await update({ avatarUrl: url });
    });
    if (ok) setPreview(null);
  }

  function removePhoto() {
    save.run(async () => {
      await deleteAvatarFile();
      await update({ avatarUrl: null });
    });
  }

  function pickColor(color: string) {
    if (color !== profile?.avatarColor) save.run(() => update({ avatarColor: color }));
  }

  const busy = save.status === "saving";

  return (
    <div className="avatar-editor">
      <div className="avatar-editor-row">
        {preview ? (
          <img className="avatar-crop-preview" src={preview.url} alt="Preview of your new profile photo" />
        ) : (
          <Avatar size="lg" />
        )}
        <div className="avatar-editor-actions">
          {preview ? (
            <>
              <p className="muted small">This is how your photo will look (cropped to a square).</p>
              <div className="button-row">
                <button type="button" className="btn btn-primary btn-sm" onClick={savePhoto} disabled={busy}>
                  <Check size={16} /> Save photo
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPreview(null)} disabled={busy}>
                  Cancel
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="button-row">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => fileInput.current?.click()} disabled={busy}>
                  <ImageUp size={16} /> {profile.avatarUrl ? "Change photo" : "Upload photo"}
                </button>
                {profile.avatarUrl && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={removePhoto} disabled={busy}>
                    <Trash2 size={16} /> Remove photo
                  </button>
                )}
              </div>
              <p className="muted small">JPG, PNG or WebP, up to 2 MB.</p>
            </>
          )}
          <input ref={fileInput} type="file" accept={ACCEPT_ATTR} hidden onChange={handleFile} />
        </div>
      </div>

      {fileError && <p className="form-error" role="alert">{fileError}</p>}

      <fieldset className="color-picker">
        <legend>Colour {profile.avatarUrl && <span className="muted small">(shown when you have no photo)</span>}</legend>
        <div className="swatches">
          {AVATAR_COLORS.map(({ name, value }) => (
            <label key={value} className="swatch" style={{ background: value }} title={name}>
              <input
                type="radio"
                name="avatar-color"
                value={value}
                checked={profile.avatarColor.toLowerCase() === value}
                onChange={() => pickColor(value)}
                disabled={busy}
              />
              <span className="visually-hidden">{name}</span>
              {profile.avatarColor.toLowerCase() === value && <Check size={16} aria-hidden="true" />}
            </label>
          ))}
        </div>
      </fieldset>

      <SaveIndicator status={save.status} error={save.error} />
    </div>
  );
}
