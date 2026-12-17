import { useState } from "react";
import { Trash2, X } from "lucide-react";
import { getProject, removeProject, saveProject } from "../utils/projects";

interface Props {
  groupId: string;
  name: string;
  onClose: () => void;
  onDelete: () => void;
}

/** Ustawienia projektu: instrukcja dla modelu i domyślne repozytorium dla wszystkich jego rozmów. */
export function ProjectSheet({ groupId, name, onClose, onDelete }: Props) {
  const initial = getProject(groupId);
  const [instructions, setInstructions] = useState(initial.instructions);
  const [repo, setRepo] = useState(initial.repo);
  const [confirm, setConfirm] = useState(false);

  const save = () => {
    saveProject(groupId, { instructions, repo });
    onClose();
  };

  return (
    <div className="k-overlay" role="dialog" aria-modal="true" aria-label={`Projekt ${name}`} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="k-adv k-project">
        <div className="k-sheet-head">
          <strong>Projekt „{name}”</strong>
          <button type="button" className="k-icon" aria-label="Zamknij" onClick={onClose}><X size={16} /></button>
        </div>
        <label className="k-field">
          <span>Instrukcja dla modelu</span>
          <textarea rows={6} maxLength={4000} value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="Np. Odpowiadaj po polsku, kod pisz w TypeScript, pytaj o szczegóły zanim zaczniesz większą zmianę." />
          <small className="k-faint">Dotyczy każdej rozmowy w tym projekcie.</small>
        </label>
        <label className="k-field">
          <span>Repozytorium GitHub (opcjonalnie)</span>
          <input value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="właściciel/repozytorium" spellCheck={false} />
          <small className="k-faint">Po otwarciu rozmowy z tego projektu ustawi się jako aktywne.</small>
        </label>
        <div className="k-task-actions">
          <button type="button" className="k-btn is-primary" onClick={save}>Zapisz</button>
          <button type="button" className="k-btn" onClick={onClose}>Anuluj</button>
          <button
            type="button"
            className={`k-btn ${confirm ? "is-danger" : ""}`}
            style={{ marginLeft: "auto" }}
            onClick={() => {
              if (!confirm) { setConfirm(true); return; }
              removeProject(groupId);
              onDelete();
              onClose();
            }}
          >
            <Trash2 size={14} /> {confirm ? "Na pewno usunąć?" : "Usuń projekt"}
          </button>
        </div>
      </div>
    </div>
  );
}
