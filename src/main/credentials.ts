import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export interface KeyBackend {
  isEncryptionAvailable(): boolean;
  getSelectedStorageBackend(): string;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
}

function normalizeKey(value: string): string {
  const key = value.trim();
  if (!key) throw new Error('Paste your Gemini API key from Google AI Studio.');
  if (/[\s\p{Cc}]/u.test(key)) {
    throw new Error('The Gemini API key contains whitespace or control characters. Copy the key again from Google AI Studio.');
  }
  try {
    // Validate header transport only. Gemini decides whether the credential is valid.
    new Headers({ 'x-goog-api-key': key });
  } catch {
    throw new Error('The Gemini API key contains characters that cannot be sent to Google. Copy the key again from Google AI Studio.');
  }
  return key;
}

export class CredentialStore {
  constructor(private readonly path: string, private readonly backend: KeyBackend,
    private readonly provider = 'Gemini', private readonly validate = normalizeKey) {}

  secure(): boolean {
    try {
      return this.backend.isEncryptionAvailable() &&
        ['gnome_libsecret', 'gnome-libsecret', 'kwallet', 'kwallet5', 'kwallet6']
          .includes(this.backend.getSelectedStorageBackend());
    } catch {
      return false;
    }
  }
  exists(): boolean { return existsSync(this.path); }
  revision(): string | undefined {
    const file = statSync(this.path, { bigint: true, throwIfNoEntry: false });
    return file ? `${file.ino}:${file.mtimeNs}` : undefined;
  }

  replace(value: string, beforeReplace?: () => void): void {
    this.requireSecure();
    const key = this.validate(value);
    const temporary = this.path + '.tmp';
    try {
      const encrypted = this.backend.encryptString(key);
      writeFileSync(temporary, encrypted, { mode: 0o600, flag: 'wx' });
      beforeReplace?.();
      renameSync(temporary, this.path);
    } catch {
      throw new Error('Could not store the key securely. Check your desktop keyring.');
    } finally {
      rmSync(temporary, { force: true });
    }
  }

  read(): string {
    this.requireSecure();
    if (!this.exists()) throw new Error(`Add a ${this.provider} API key in Settings.`);
    try {
      return this.backend.decryptString(readFileSync(this.path));
    } catch {
      throw new Error('Could not unlock the key. Check your desktop keyring or replace the key.');
    }
  }

  remove(): void {
    rmSync(this.path, { force: true });
  }

  private requireSecure(): void {
    if (!this.secure()) throw new Error('A secure desktop keyring is unavailable. Unlock or configure Secret Service or KWallet, then restart Y4 Video Studio.');
  }
}

// Fixed native GTK dialog. The secret travels over a private stdout pipe to main.
const prompt = `
import json
import sys
import gi
gi.require_version("Gtk", "3.0")
from gi.repository import Gdk, Gtk
provider = sys.argv[1]
passphrase = len(sys.argv) > 2 and sys.argv[2] == "passphrase"
label = "Backup archive passphrase" if passphrase else provider + " API key"
dialog = Gtk.Dialog(title="Y4 Video Studio — " + label, modal=True)
dialog.add_button("Cancel", Gtk.ResponseType.CANCEL)
dialog.add_button("Continue" if passphrase else "Save key", Gtk.ResponseType.OK)
dialog.set_default_response(Gtk.ResponseType.OK)
dialog.set_keep_above(True)
entry = Gtk.Entry()
entry.set_visibility(False)
entry.set_activates_default(True)
entry.set_placeholder_text(label)
entry.set_max_length(1024)
entry.set_margin_start(18)
entry.set_margin_end(18)
entry.set_margin_top(18)
entry.set_margin_bottom(18)
dialog.get_content_area().add(entry)
error = Gtk.Label()
error.set_line_wrap(True)
dialog.get_content_area().add(error)

def paste(widget):
    widget.stop_emission_by_name("paste-clipboard")
    clipboard = Gtk.Clipboard.get(Gdk.SELECTION_CLIPBOARD)
    # Trim before GTK can truncate a multiline paste at its first newline.
    copied = clipboard.wait_for_text() or ""
    text = copied if passphrase else copied.strip()
    if not text:
        error.set_text("The clipboard has no API key to paste.")
    elif (any(character in text for character in "\\r\\n") if passphrase else any(character.isspace() for character in text)):
        error.set_text("The copied text contains whitespace inside the key. Copy the key again from the provider.")
    elif len(text) > 1024:
        error.set_text("The copied API key is too long.")
    else:
        widget.set_text(text)
        widget.set_position(-1)
        error.set_text("")

entry.connect("paste-clipboard", paste)
paste_button = Gtk.Button(label="Paste passphrase" if passphrase else "Paste key")
paste_button.connect("clicked", lambda *_: entry.emit("paste-clipboard"))
dialog.get_content_area().add(paste_button)
dialog.show_all()
entry.grab_focus()
if dialog.run() == Gtk.ResponseType.OK:
    sys.stdout.write(json.dumps(entry.get_text()))
dialog.destroy()
`;

export async function promptForKey(provider = 'Gemini', archivePassphrase = false, signal?: AbortSignal): Promise<string | null> {
  try {
    const { stdout } = await promisify(execFile)('/usr/bin/python3', ['-I', '-c', prompt, provider, ...(archivePassphrase ? ['passphrase'] : [])], {
      timeout: 180_000, signal,
    });
    if (!stdout) return null;
    const value: unknown = JSON.parse(stdout);
    if (typeof value !== 'string') throw new Error();
    return value;
  } catch {
    throw new Error('The secure key dialog could not open. Check the graphical session and GTK 3 Python bindings.');
  }
}
