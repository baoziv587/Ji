package app

// What is pasted in the input besides text: files copied in the Finder,
// attached where they are, and a picture with no file, a screenshot say,
// written to one first, as the agent takes files by their paths.

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"time"

	"github.com/egoist/mygo/transfer"
	"github.com/egoist/mygo/ui"
)

// PastedFor is how long a pasted picture is kept: its session may read it
// again when it goes on.
const PastedFor = 30 * 24 * time.Hour

// pastedName is the time layout that names a pasted picture's file, and
// pastedPattern what matches such names, numbered ones too.
const (
	pastedName    = "Pasted 2006-01-02 at 15.04.05"
	pastedPattern = "Pasted ????-??-?? at ??.??.??*.png"
)

// paste attaches the files or the picture on the clipboard, and reports
// whether it did; text, its text, is otherwise typed. The Finder puts the
// files' names there as text, so files come first; a picture comes last, as
// cells of a spreadsheet are copied with one of them.
func (a *App) paste(view *sessionView, clipboard ui.Services, text string) bool {
	// An error is a clipboard without files
	paths, _ := clipboard.ReadClipboardData(transfer.FileList, transfer.URIList).Files()
	if len(paths) > 0 {
		a.attach(view, paths...)
		return true
	}
	if text != "" || a.PasteDir == "" {
		return false
	}
	picture, err := clipboard.ReadClipboardData(transfer.PNG).Read(transfer.PNG)
	if err != nil || len(picture) == 0 {
		return false
	}
	a.pastePicture(view, picture)
	return true
}

// pastePicture writes the picture to a file and attaches it. A message sent
// meanwhile waits for it, and stays in the input when it cannot be written.
func (a *App) pastePicture(view *sessionView, picture []byte) {
	view.pasting++
	a.async(func() {
		path, err := writePasted(a.PasteDir, picture, time.Now())
		a.update(func() {
			view.pasting--
			if err != nil {
				view.sendPasted = false
				a.toast = &toast{message: "Could not paste the image: " + err.Error()}
				return
			}
			a.attach(view, path)
			if view.sendPasted && view.pasting == 0 {
				view.sendPasted = false
				a.send(view)
			}
		})
	})
}

// writePasted writes the picture to a file of its own in dir, named by when
// it was pasted, and returns its path.
func writePasted(dir string, picture []byte, now time.Time) (string, error) {
	// A screenshot can show anything: only the person reads them
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	f, err := createPasted(dir, now.Format(pastedName))
	if err != nil {
		return "", err
	}
	_, err = f.Write(picture)
	if err = errors.Join(err, f.Close()); err != nil {
		_ = os.Remove(f.Name())
		return "", err
	}
	return f.Name(), nil
}

// createPasted creates name.png in dir, numbered when there is one already.
func createPasted(dir, name string) (*os.File, error) {
	path := filepath.Join(dir, name+".png")
	for n := 2; ; n++ {
		f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if !errors.Is(err, fs.ErrExist) {
			return f, err
		}
		path = filepath.Join(dir, fmt.Sprintf("%s (%d).png", name, n))
	}
}

// CleanPasted removes the pictures pasted into dir before the time given,
// and nothing else that is there.
func CleanPasted(dir string, before time.Time) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, entry := range entries {
		if ours, _ := filepath.Match(pastedPattern, entry.Name()); !ours {
			continue
		}
		info, err := entry.Info()
		if err == nil && info.Mode().IsRegular() && info.ModTime().Before(before) {
			_ = os.Remove(filepath.Join(dir, entry.Name()))
		}
	}
}
