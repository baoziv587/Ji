package app

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/egoist/mygo/transfer"
	"github.com/egoist/mygo/ui"
)

// pasteInto pastes data in the input, where "see " is typed.
func pasteInto(t *testing.T, a *App, data transfer.Data) *ui.Tester {
	t.Helper()
	tt := ui.NewTester(a.View, 1100, 700)
	if err := tt.Click("Message"); err != nil {
		t.Fatal(err)
	}
	tt.Type("see ")
	tt.SetClipboardData(data)
	tt.Command("paste")
	tt.Frame()
	return tt
}

// pictureOf is the picture at path as a screenshot puts it on the
// clipboard, with no file.
func pictureOf(t *testing.T, path string) transfer.Representation {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return transfer.Bytes(transfer.PNG, b)
}

func TestPastedFilesAreAttachedWhereTheyAre(t *testing.T) {
	a, _ := testApp()
	shot, notes, _ := files(t)
	copied, err := transfer.FileData(shot, notes)
	if err != nil {
		t.Fatal(err)
	}
	// The Finder copies the names as text too
	names := transfer.NewItem(transfer.Bytes(transfer.Text, []byte("shot.png\nnotes.md")))

	pasteInto(t, a, transfer.New(append(copied.Items(), names)...))

	view := a.views["a"]
	if got := pathsOf(view.files); !slices.Equal(got, []string{shot, notes}) {
		t.Errorf("attached %q", got)
	}
	if view.draft != "see " {
		t.Errorf("the input holds %q", view.draft)
	}
}

func TestAPastedPictureIsAttachedFromAFileOfItsOwn(t *testing.T) {
	a, f := testApp()
	a.PasteDir = filepath.Join(t.TempDir(), "pasted")
	shot, _, _ := files(t)
	data := transfer.New(transfer.NewItem(pictureOf(t, shot)))

	tt := pasteInto(t, a, data)
	tt.Command("paste")
	tt.Frame()

	view := a.views["a"]
	if len(view.files) != 2 || view.files[0].path == view.files[1].path ||
		view.files[0].thumb == nil {
		t.Fatalf("attached %+v", view.files)
	}
	want, _ := os.ReadFile(shot)
	if got, err := os.ReadFile(view.files[0].path); err != nil || !slices.Equal(got, want) {
		t.Errorf("the file is not the picture: %v", err)
	}

	paths := pathsOf(view.files)
	tt.Key(0, ui.KeyEnter)
	if !slices.Equal(f.sent["a"], []string{"see"}) || !slices.Equal(f.files, paths) {
		t.Errorf("sent %q with %q", f.sent["a"], f.files)
	}
}

func TestTextCopiedWithAPictureIsPastedAsText(t *testing.T) {
	a, _ := testApp()
	a.PasteDir = t.TempDir()
	shot, _, _ := files(t)

	pasteInto(t, a, transfer.New(transfer.NewItem(
		transfer.Bytes(transfer.Text, []byte("1\t2")),
		pictureOf(t, shot),
	)))

	view := a.views["a"]
	if view.draft != "see 1\t2" || len(view.files) != 0 {
		t.Errorf("the input holds %q, with %+v", view.draft, view.files)
	}
}

func TestAMessageWaitsForThePicturePasted(t *testing.T) {
	a, f := testApp()
	a.PasteDir = t.TempDir()
	shot, _, _ := files(t)
	view := a.views["a"]
	var writing []func()
	a.async = func(fn func()) { writing = append(writing, fn) }
	pasteInto(t, a, transfer.New(transfer.NewItem(pictureOf(t, shot))))

	a.send(view)
	if len(f.sent["a"]) != 0 || view.draft != "see " {
		t.Fatalf("sent %q before the picture was written", f.sent["a"])
	}

	a.async = func(fn func()) { fn() }
	for _, fn := range writing {
		fn()
	}
	if !slices.Equal(f.sent["a"], []string{"see"}) || len(f.files) != 1 {
		t.Errorf("sent %q with %q", f.sent["a"], f.files)
	}
}

func TestAPictureThatCannotBeWrittenLeavesTheMessage(t *testing.T) {
	a, f := testApp()
	shot, notes, _ := files(t)
	// A file is where the folder would be
	a.PasteDir = notes

	pasteInto(t, a, transfer.New(transfer.NewItem(pictureOf(t, shot))))

	view := a.views["a"]
	if len(view.files) != 0 || view.pasting != 0 || view.draft != "see " || len(f.sent["a"]) != 0 {
		t.Errorf("attached %+v, the input holds %q", view.files, view.draft)
	}
}

func TestCleanPastedRemovesOldPicturesAlone(t *testing.T) {
	dir := t.TempDir()
	now := time.Now()
	old := now.Add(-2 * PastedFor)
	stale, err := writePasted(dir, []byte("old"), old)
	if err != nil {
		t.Fatal(err)
	}
	fresh, err := writePasted(dir, []byte("new"), now)
	if err != nil {
		t.Fatal(err)
	}
	other := filepath.Join(dir, "mine.png")
	if err := os.WriteFile(other, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{stale, other} {
		if err := os.Chtimes(path, old, old); err != nil {
			t.Fatal(err)
		}
	}

	CleanPasted(dir, now.Add(-PastedFor))

	left, _ := filepath.Glob(filepath.Join(dir, "*"))
	if want := []string{fresh, other}; !slices.Equal(left, want) {
		t.Errorf("left %q, want %q", left, want)
	}
}
