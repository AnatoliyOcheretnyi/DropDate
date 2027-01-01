package tmdb

import (
	"context"
	"errors"
)

// EnableTestTitleTranslation gives tests of other packages a fake title model.
func EnableTestTitleTranslation(c *Client, titles func(context.Context, []string) ([]string, error)) {
	enableTestTranslation(c, func(context.Context, translationInput) (translationInput, error) {
		return translationInput{}, errors.New("unexpected")
	})
	c.machine.translateTitles = titles
}
