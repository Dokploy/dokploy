package api

import (
	"encoding/json"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/jackc/pgx/v5/pgtype"
)

// Timestamp prints like JavaScript's Date.toISOString(), which is what Node returns.
type Timestamp time.Time

func (t Timestamp) MarshalJSON() ([]byte, error) {
	return json.Marshal(time.Time(t).UTC().Format("2006-01-02T15:04:05.000Z"))
}

func (Timestamp) Schema(huma.Registry) *huma.Schema {
	return &huma.Schema{Type: huma.TypeString, Format: "date-time"}
}

// pgx reads "timestamp without time zone" as UTC, the same way drizzle does.
func timestampPtr(ts pgtype.Timestamp) *Timestamp {
	if !ts.Valid {
		return nil
	}
	t := Timestamp(ts.Time)
	return &t
}

func textPtr(t pgtype.Text) *string {
	if !t.Valid {
		return nil
	}
	return &t.String
}

func boolPtr(b pgtype.Bool) *bool {
	if !b.Valid {
		return nil
	}
	return &b.Bool
}

func nonNil(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}
