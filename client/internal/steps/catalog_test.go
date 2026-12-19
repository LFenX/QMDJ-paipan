package steps

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestPublishedCatalog(t *testing.T) {
	for name, embedded := range map[string]json.RawMessage{"fields.json": FieldsJSON, "rules.json": RulesJSON} {
		published, err := os.ReadFile(filepath.Join("..", "..", "..", "docs", "api", name))
		if err != nil {
			t.Fatal(err)
		}
		if !json.Valid(embedded) || !bytes.Equal(embedded, published) {
			t.Errorf("%s 与公开文档不一致", name)
		}
	}
}
