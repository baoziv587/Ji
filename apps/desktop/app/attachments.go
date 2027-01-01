package app

// The files attached to the next message, chosen, pasted or dropped on
// the session: in the input, a picture as a thumbnail, any other file as the
// mark of its kind and its name, each with a button that takes it off.

import (
	"fmt"
	"image"
	"os"
	"path/filepath"
	"slices"

	"github.com/egoist/mygo/ui"

	"desktop/format"
	"desktop/ui/components"
	"desktop/ui/icons"
)

// thumbSize is how big a picture shows in the input, in DIPs.
const thumbSize = 56

// thumbPixels is the shorter side of a thumbnail: twice its size, for a
// Retina screen, which a photo of many megapixels is scaled down to once,
// off the main thread, so that only that much stays in memory.
const thumbPixels = 2 * thumbSize

type attachment struct {
	path string
	// Read off the main thread: the file's size, -1 until then, and a
	// picture's thumbnail.
	size  int64
	thumb *ui.Bitmap
}

// pathsOf is the files' paths, as a message sends them.
func pathsOf(files []attachment) []string {
	paths := make([]string, len(files))
	for i, f := range files {
		paths[i] = f.path
	}
	return paths
}

// attach adds files to the next message, each once.
func (a *App) attach(view *sessionView, paths ...string) {
	for _, path := range paths {
		if fileIndex(view.files, path) >= 0 {
			continue
		}
		view.files = append(view.files, attachment{path: path, size: -1})
		a.async(func() {
			info, err := os.Stat(path)
			var thumb image.Image
			if err == nil && info.Mode().IsRegular() && isPicture(path) {
				thumb = thumbnail(path)
			}
			a.update(func() {
				i := fileIndex(view.files, path)
				switch {
				case i < 0:
				case err == nil && info.IsDir():
					view.files = slices.Delete(view.files, i, i+1)
					a.toast = &toast{
						message: filepath.Base(path) + " is a folder: attach the files in it",
					}
				case err == nil:
					view.files[i].size = info.Size()
					if thumb != nil {
						view.files[i].thumb = ui.NewBitmap(thumb)
					}
				}
			})
		})
	}
}

// chooseFiles asks for files to attach to the next message.
func (a *App) chooseFiles(view *sessionView) {
	if a.ChooseFiles == nil {
		return
	}
	a.async(func() {
		paths, err := a.ChooseFiles()
		a.update(func() {
			if err != nil {
				a.toast = &toast{message: "Could not choose files: " + err.Error()}
				return
			}
			a.attach(view, paths...)
			view.refocus = true
		})
	})
}

func (a *App) detach(view *sessionView, path string) {
	if i := fileIndex(view.files, path); i >= 0 {
		view.files = slices.Delete(view.files, i, i+1)
	}
	view.refocus = true
}

// fileIndex is where path is among the files attached, -1 when it is not.
func fileIndex(files []attachment, path string) int {
	return slices.IndexFunc(files, func(f attachment) bool { return f.path == path })
}

// attachments is the files attached to the next message, over the text
// typed.
func (a *App) attachments(c *ui.Context, view *sessionView) {
	if len(view.files) == 0 {
		return
	}
	ui.Row(c).Wrap().Gap(8).Padding(4, 4, 2).Children(func() {
		for _, f := range view.files {
			a.attachmentTile(c.Key("file:"+f.path), view, f)
		}
	})
}

// attachmentTile is one file attached: the button that takes it off shows
// as the pointer is over it, or the keys reach the button.
func (a *App) attachmentTile(c *ui.Context, view *sessionView, f attachment) {
	t := c.Theme()
	p := components.PaletteOf(t)
	name := filepath.Base(f.path)
	tile := ui.Box(c).Shrink(0)
	hovered := tile.Hovered()
	tile.Children(func() {
		if f.thumb != nil {
			ui.Image(c, f.thumb).
				Size(thumbSize, thumbSize).
				Fit(ui.Cover).
				Radius(10).
				Border(1, p.Border).
				Label(name).
				Tooltip(f.path)
		} else {
			components.FileChip(c, f.path, fileDetail(f)).Height(thumbSize)
		}

		remove := ui.ButtonBase(c).
			Absolute().
			Top(-6).
			Right(-6).
			Size(20, 20).
			Center().
			Radius(999).
			Background(p.Foreground).
			FocusRing(false).
			Label("Remove " + name)
		components.FocusRing(remove, p, 0)
		if !hovered && !remove.FocusVisible() {
			remove.Opacity(0)
		}
		remove.Children(func() {
			ui.Icon(c, icons.X).FontSize(12).TextColor(p.Background)
		})
		if remove.Clicked() {
			a.detach(view, f.path)
		}
	})
}

// fileDetail is what is known of a file besides its name: its kind and
// its size, once read.
func fileDetail(f attachment) string {
	kind := components.FileExt(f.path)
	if kind == "" {
		kind = "File"
	}
	if f.size < 0 {
		return kind
	}
	return fmt.Sprintf("%s · %s", kind, format.Bytes(f.size))
}
