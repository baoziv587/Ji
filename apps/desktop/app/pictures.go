package app

// Pictures made smaller: to a thumbnail in the input, and to what a model
// is shown. The files stay as they are.

import (
	"bytes"
	"image"
	"math"

	"github.com/kovidgoyal/imaging"

	"desktop/agent"
	"desktop/ui/components"
)

// maxShownWidth and maxShownHeight are the most a model is shown of a
// picture, in pixels: a long screenshot stays readable, and Claude refuses
// a side over 8000.
const (
	maxShownWidth  = 1024
	maxShownHeight = 8000
)

// maxShownBytes is the biggest picture the service takes, as providers refuse
// more: of one still bigger, very tall, the model has only the path.
const maxShownBytes = 5 << 20

// maxPixels is the most a picture is decoded from: decoding takes them all
// at once. A bigger one shows its mark.
const maxPixels = 50_000_000

// decodeSlots is how many pictures are decoded at once: each can take
// hundreds of megabytes while it is, and many are dropped together.
var decodeSlots = make(chan struct{}, 2)

// isPicture is whether the file is a picture of a kind that models take.
func isPicture(path string) bool {
	switch components.FileExt(path) {
	case "PNG", "JPG", "JPEG", "GIF", "WEBP":
		return true
	}
	return false
}

// openPicture is the picture at path, turned as its camera says and in
// sRGB; an animation's first frame.
func openPicture(path string) (image.Image, error) {
	return imaging.Open(path, imaging.MaxPixels(maxPixels))
}

// thumbnail is the picture at path scaled down to cover thumbPixels
// square, nil when it cannot be read or is too big to decode.
func thumbnail(path string) image.Image {
	decodeSlots <- struct{}{}
	defer func() { <-decodeSlots }()

	src, err := openPicture(path)
	if err != nil {
		return nil
	}
	b := src.Bounds()
	scale := min(1, float64(thumbPixels)/float64(min(b.Dx(), b.Dy())))
	w, h := max(1, int(float64(b.Dx())*scale)), max(1, int(float64(b.Dy())*scale))
	return imaging.Resize(src, w, h, imaging.CatmullRom)
}

// imagesOf is what a model is shown of the pictures among the files that
// are wider or taller than that, by path; the service reads the others, and
// those that cannot be decoded, from their files. Off the main thread.
func imagesOf(files []attachment) map[string]agent.Image {
	images := map[string]agent.Image{}
	for _, f := range files {
		if !isPicture(f.path) {
			continue
		}
		if shown, ok := shrunk(f.path); ok {
			images[f.path] = shown
		}
	}
	return images
}

// shrunk is the picture at path scaled down to fit maxShownWidth and
// maxShownHeight, in proportion, and whether it had to be and could: a JPEG
// stays one, any other becomes a PNG.
func shrunk(path string) (agent.Image, bool) {
	size, _, err := imaging.OpenConfig(path)
	// Either side, as a photo can be stored on its side
	if err != nil || max(size.Width, size.Height) <= maxShownWidth {
		return agent.Image{}, false
	}

	decodeSlots <- struct{}{}
	defer func() { <-decodeSlots }()
	src, err := openPicture(path)
	if err != nil {
		return agent.Image{}, false
	}
	width, height := float64(src.Bounds().Dx()), float64(src.Bounds().Dy())
	scale := min(maxShownWidth/width, maxShownHeight/height)
	if scale >= 1 {
		return agent.Image{}, false
	}
	w, h := max(1, int(math.Round(width*scale))), max(1, int(math.Round(height*scale)))
	small := imaging.Resize(src, w, h, imaging.CatmullRom)

	format, mimeType := imaging.PNG, "image/png"
	switch components.FileExt(path) {
	case "JPG", "JPEG":
		format, mimeType = imaging.JPEG, "image/jpeg"
	}
	var out bytes.Buffer
	err = imaging.Encode(&out, small, format, imaging.JPEGQuality(85))
	if err != nil || out.Len() > maxShownBytes {
		return agent.Image{}, false
	}
	return agent.Image{Data: out.Bytes(), MIMEType: mimeType}, true
}
