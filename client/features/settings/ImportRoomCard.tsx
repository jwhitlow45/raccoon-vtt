import { useState, type FormEvent } from "react";
import { generatePassphrase } from "#shared/passphrase.ts";
import { Card, ErrorText, Field } from "../../components/Field.tsx";
import { ActFile, ActionRow, FillIn, Leave, Line, Main } from "../../components/kinds/index.ts";
import { usePressGuard } from "../../components/rowsInPlace.ts";
import { besideCheck, CHECK_WAIT, useTurnstile } from "../../components/Turnstile.tsx";
import { api } from "../../lib/api.ts";
import { rememberedName, rememberName } from "../../lib/device.ts";
import { rememberRoom } from "../../lib/knownRooms.ts";
import { theme } from "../../lib/theme.ts";
import { passwordProblem } from "../dm/invite.ts";
import { formatBytes, importErrorText, importFileProblem, soundsLeftOutText } from "./backup.ts";

type Created = { roomId: string; dmLink: string; password: string };

/**
 * Import a room from a backup zip on the Home page (design 16.4). It makes a
 * new room with new IDs and a new DM link, so it counts as creating a room
 * and the creator becomes its DM, the same as the create form.
 *
 * An import that left sounds out says so before the DM link shows
 * (docs/design/design-v1-music.md 6.7), since the link's page replaces
 * this card: one more tap, and only then.
 */
export function ImportRoomCard(props: { onImported(created: Created): void }) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [dmName, setDmName] = useState(rememberedName);
  const [password, setPassword] = useState(() => generatePassphrase());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [leftOut, setLeftOut] = useState<{ created: Created; count: number; offered: boolean } | null>(null);
  const turnstile = useTurnstile();
  const fileProblem = file ? importFileProblem(file) : null;
  const pwProblem = password.length > 0 ? passwordProblem(password) : null;
  // The form comes up where Import from a backup was, so the second tap of a double tap would open the file picker.
  const guard = usePressGuard([`${open}`]);

  if (leftOut) {
    return (
      <Card title="Import a room">
        <p role="status" style={{ margin: 0, fontSize: theme.font.body14, lineHeight: theme.leading.body }}>
          {soundsLeftOutText(leftOut.count, leftOut.offered)}
        </p>
        <ActionRow main={<Main onClick={() => props.onImported(leftOut.created)}>Show the DM link</Main>} />
      </Card>
    );
  }

  if (!open) {
    return (
      <Card title="Import a room">
        <p style={{ margin: 0, color: theme.color.textMuted, fontSize: theme.font.body14 }}>Restore a room from a backup file that a DM downloaded.</p>
        <div {...guard}>
          <ActionRow
            main={
              <Main solid={false} onClick={() => setOpen(true)}>
                Import from a backup
              </Main>
            }
          />
        </div>
      </Card>
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    // The busy Import button ignores taps, but Enter in a field still submits the form.
    if (busy) return;
    setError(null);
    if (!file) return setError("Pick the backup file first.");
    const problem = importFileProblem(file) ?? passwordProblem(password);
    if (problem) return setError(problem);
    if (!dmName.trim()) return setError("Enter your name. You will be the DM.");
    if (turnstile.required && !turnstile.token) {
      if (turnstile.failed) turnstile.reset();
      else setError(CHECK_WAIT);
      return;
    }
    setBusy(true);
    try {
      const res = await api.importRoom(
        file,
        {
          ...(name.trim() ? { name: name.trim() } : {}),
          playerPassword: password,
          dmName: dmName.trim(),
          ...(turnstile.token ? { turnstileToken: turnstile.token } : {}),
        },
        { onWaiting: setWaiting },
      );
      rememberName(dmName.trim());
      // As for a created room (Home.tsx): the DM link that follows is shown
      // once, so the room is remembered before it. A blank name is the
      // backup's, which Home reads from the server.
      rememberRoom({ roomId: res.roomId, name: name.trim(), me: { role: "dm", member: { name: dmName.trim() } } });
      const created = { roomId: res.roomId, dmLink: res.dmLink, password };
      const count = res.soundsLeftOut ?? 0;
      if (count > 0) {
        // Only to say why: a server without sound files leaves every sound out. Unknown, the plain count is said.
        const offered = await api.getConfig().then(
          (config) => config.roomSound,
          () => true,
        );
        setLeftOut({ created, count, offered });
      } else props.onImported(created);
    } catch (err) {
      setError(importErrorText(err));
    } finally {
      setBusy(false);
      turnstile.reset();
    }
  }

  return (
    <Card title="Import a room">
      <form {...guard} onSubmit={submit} style={{ display: "grid", gap: theme.space(3) }}>
        <div style={{ display: "grid", gap: theme.space(1) }}>
          <span style={{ fontSize: theme.font.body14, fontWeight: theme.weight.strong }}>Backup file</span>
          <Line>
            <ActFile
              accept=".zip,application/zip"
              disabled={busy}
              onFiles={([picked]) => {
                setFile(picked ?? null);
                setError(null);
              }}
            >
              {file ? "Pick another file…" : "Pick the backup file…"}
            </ActFile>
          </Line>
          {file ? (
            <span style={{ fontSize: theme.font.small, color: fileProblem ? theme.color.dangerText : theme.color.textMuted }}>
              {fileProblem ?? `${file.name}, ${formatBytes(file.size)}`}
            </span>
          ) : null}
        </div>
        <Field
          label="New room name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={80}
          hint="Leave it empty to keep the name in the backup."
        />
        <Field
          label="Your name"
          value={dmName}
          onChange={(e) => setDmName(e.target.value)}
          maxLength={80}
          autoComplete="nickname"
          hint="You will be the DM of the new room."
        />
        <Field
          label="Player password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          maxLength={128}
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          hint="Players type this to join the new room. At least 8 characters."
          error={pwProblem}
          wrapTrailing
          trailing={
            <FillIn onClick={() => setPassword(generatePassphrase())} aria-label="New, suggest another password">
              New
            </FillIn>
          }
        />
        {turnstile.widget}
        <ErrorText>{besideCheck(error, turnstile)}</ErrorText>
        {busy ? (
          <p role="status" style={{ margin: 0, color: theme.color.textMuted, fontSize: theme.font.body14, lineHeight: theme.leading.body }}>
            {waiting ? "Waiting for the server…" : "Uploading and checking every image. A big backup takes a few minutes."}
          </p>
        ) : null}
        <ActionRow
          main={
            <Main submit busy={busy} busyWords="Importing" disabled={turnstile.pending || !file || fileProblem !== null}>
              Import room
            </Main>
          }
          leave={
            <Leave onClick={() => setOpen(false)} disabled={busy}>
              Cancel
            </Leave>
          }
        />
      </form>
    </Card>
  );
}
