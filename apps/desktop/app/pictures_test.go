package app

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/gif"
	"image/jpeg"
	"image/png"
	"math/rand/v2"
	"os"
	"path/filepath"
	"testing"
)

// writePicture writes a blank picture of that size to a file of name.
func writePicture(t *testing.T, name string, w, h int) string {
	t.Helper()
	return savePicture(t, name, image.NewRGBA(image.Rect(0, 0, w, h)))
}

// savePicture writes the picture to a file of name, in the format of its
// extension.
func savePicture(t *testing.T, name string, picture image.Image) string {
	t.Helper()
	var b bytes.Buffer
	var err error
	switch filepath.Ext(name) {
	case ".jpg":
		err = jpeg.Encode(&b, picture, nil)
	case ".gif":
		err = gif.Encode(&b, picture, nil)
	default:
		err = png.Encode(&b, picture)
	}
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(path, b.Bytes(), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

// turn has the JPEG at path say that its camera was held on its side.
func turn(t *testing.T, path string) {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	// One entry, the orientation (0x0112), a short of 6
	exif := []byte("Exif\x00\x00MM\x00\x2a\x00\x00\x00\x08\x00\x01" +
		"\x01\x12\x00\x03\x00\x00\x00\x01\x00\x06\x00\x00\x00\x00\x00\x00")
	segment := binary.BigEndian.AppendUint16([]byte{0xff, 0xe1}, uint16(len(exif)+2))
	turned := append(append(append([]byte{}, b[:2]...), append(segment, exif...)...), b[2:]...)
	if err := os.WriteFile(path, turned, 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestPicturesAreShownToTheModelAtMost1024By8000(t *testing.T) {
	onItsSide := writePicture(t, "phone.jpg", 2000, 1500)
	turn(t, onItsSide)

	for _, c := range []struct {
		path, kind string
		w, h       int
	}{
		{writePicture(t, "shot.png", 2048, 1000), "image/png", 1024, 500},
		{writePicture(t, "photo.jpg", 4096, 3072), "image/jpeg", 1024, 768},
		{writePicture(t, "moving.gif", 2048, 512), "image/png", 1024, 256},
		// Shows 1500 by 2000
		{onItsSide, "image/jpeg", 1024, 1365},
		{writePicture(t, "edge.png", 1024, 1024), "", 0, 0},
		{writePicture(t, "tall.png", 1000, 4000), "", 0, 0},
		{writePicture(t, "scrolled.png", 1170, 10000), "image/png", 936, 8000},
		{writePicture(t, "thread.png", 1, 20000), "image/png", 1, 8000},
	} {
		shown, ok := imagesOf([]attachment{{path: c.path}})[c.path]
		if !ok {
			if c.kind != "" {
				t.Errorf("%s is sent as it is", filepath.Base(c.path))
			}
			continue
		}
		size, _, err := image.DecodeConfig(bytes.NewReader(shown.Data))
		if err != nil || shown.MIMEType != c.kind || size.Width != c.w || size.Height != c.h {
			t.Errorf("%s is shown as %s, %dx%d (%v)",
				filepath.Base(c.path), shown.MIMEType, size.Width, size.Height, err)
		}
	}
}

func TestAPictureThatCannotBeDecodedIsLeftToTheService(t *testing.T) {
	path := filepath.Join(t.TempDir(), "broken.png")
	if err := os.WriteFile(path, []byte("no picture"), 0o600); err != nil {
		t.Fatal(err)
	}
	images := imagesOf([]attachment{{path: path}, {path: "/gone.png"}, {path: "/notes.md"}})
	if len(images) != 0 {
		t.Errorf("images %v", images)
	}
}

// The service refuses the whole message with a picture too big for it.
func TestAPictureStillTooBigOnceShrunkIsLeftToTheService(t *testing.T) {
	noise := image.NewNRGBA(image.Rect(0, 0, 1100, 4000))
	random := rand.New(rand.NewPCG(1, 2))
	for i := range noise.Pix {
		noise.Pix[i] = uint8(random.Uint32()) | 0x0f
	}
	path := savePicture(t, "noise.png", noise)

	if images := imagesOf([]attachment{{path: path}}); len(images) != 0 {
		t.Errorf("sent %d bytes", len(images[path].Data))
	}
}

func TestABigPictureGoesSmallerWithItsMessage(t *testing.T) {
	a, f := testApp()
	shot, _, _ := files(t)
	view := a.views["a"]
	a.attach(view, shot)

	a.send(view)

	size, _, err := image.DecodeConfig(bytes.NewReader(f.images[shot].Data))
	if err != nil || size.Width != 1024 || size.Height != 768 {
		t.Errorf("shown %dx%d (%v)", size.Width, size.Height, err)
	}
}
