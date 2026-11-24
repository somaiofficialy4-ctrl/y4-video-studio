import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export interface KeyBackend {
  isEncryptionAvailable(): boolean;
  getSelectedStorageBackend(): string;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
}

export class CredentialStore {
  constructor(private readonly path: string, private readonly backend: KeyBackend) {}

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

  replace(value: string): void {
    this.requireSecure();
    if (!/^[A-Za-z0-9_-]{20,256}$/.test(value)) throw new Error('Enter a valid Gemini API key.');
    const temporary = this.path + '.tmp';
    try {
      const encrypted = this.backend.encryptString(value);
      writeFileSync(temporary, encrypted, { mode: 0o600, flag: 'wx' });
      renameSync(temporary, this.path);
    } catch {
      throw new Error('Could not store the key securely. Check your desktop keyring.');
    } finally {
      rmSync(temporary, { force: true });
    }
  }

  read(): string {
    this.requireSecure();
    if (!this.exists()) throw new Error('Add a Gemini API key in Settings.');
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
import sys
import gi
gi.require_version("Gtk", "3.0")
from gi.repository import Gtk
dialog = Gtk.Dialog(title="Y4 Video Studio — Gemini API key", modal=True)
dialog.add_button("Cancel", Gtk.ResponseType.CANCEL)
dialog.add_button("Save key", Gtk.ResponseType.OK)
dialog.set_default_response(Gtk.ResponseType.OK)
dialog.set_keep_above(True)
entry = Gtk.Entry()
entry.set_visibility(False)
entry.set_max_length(256)
entry.set_activates_default(True)
entry.set_placeholder_text("Gemini API key")
entry.set_margin_start(18)
entry.set_margin_end(18)
entry.set_margin_top(18)
entry.set_margin_bottom(18)
dialog.get_content_area().add(entry)
dialog.show_all()
entry.grab_focus()
if dialog.run() == Gtk.ResponseType.OK:
    sys.stdout.write(entry.get_text().strip())
dialog.destroy()
`;

export async function promptForKey(): Promise<string | null> {
  try {
    const { stdout } = await promisify(execFile)('/usr/bin/python3', ['-I', '-c', prompt], {
      timeout: 180_000, maxBuffer: 4096,
    });
    return stdout || null;
  } catch {
    throw new Error('The secure key dialog could not open. Check the graphical session and GTK 3 Python bindings.');
  }
}
