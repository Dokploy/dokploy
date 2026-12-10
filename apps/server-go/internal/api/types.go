package api

import (
	"encoding/json"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/jackc/pgx/v5/pgtype"
)

// Timestamp serializes like JavaScript's Date.toISOString (millisecond precision, UTC), which is
// what the Node API returns for the same columns.
type Timestamp time.Time

func (t Timestamp) MarshalJSON() ([]byte, error) {
	return json.Marshal(time.Time(t).UTC().Format("2006-01-02T15:04:05.000Z"))
}

func (Timestamp) Schema(huma.Registry) *huma.Schema {
	return &huma.Schema{Type: huma.TypeString, Format: "date-time"}
}

// Drizzle reads "timestamp without time zone" columns as UTC; pgx returns them with no location.
func timestampPtr(ts pgtype.Timestamp) *Timestamp {
	if !ts.Valid {
		return nil
	}
	t := Timestamp(time.Date(ts.Time.Year(), ts.Time.Month(), ts.Time.Day(), ts.Time.Hour(),
		ts.Time.Minute(), ts.Time.Second(), ts.Time.Nanosecond(), time.UTC))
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
