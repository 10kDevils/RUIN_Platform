package main

// A reader for WoW SavedVariables files: a list of `Name = value` lines
// where values are tables, strings, numbers, booleans or nil. That's all the
// game ever writes, so this is not a full Lua parser.

import (
	"fmt"
	"strconv"
	"strings"
)

type svParser struct {
	src []byte
	pos int
}

// ParseSavedVariables returns each top-level assignment. Tables become
// map[string]any (keys as strings: numbers print without a decimal point)
// or []any when every key is 1..n.
func ParseSavedVariables(src []byte) (map[string]any, error) {
	p := &svParser{src: src}
	out := map[string]any{}
	for {
		p.skip()
		if p.pos >= len(p.src) {
			return out, nil
		}
		name := p.ident()
		if name == "" {
			return nil, p.errf("expected a variable name")
		}
		p.skip()
		if !p.eat('=') {
			return nil, p.errf("expected '=' after %s", name)
		}
		v, err := p.value()
		if err != nil {
			return nil, err
		}
		out[name] = v
	}
}

func (p *svParser) errf(f string, a ...any) error {
	line := 1 + strings.Count(string(p.src[:min(p.pos, len(p.src))]), "\n")
	return fmt.Errorf("line %d: %s", line, fmt.Sprintf(f, a...))
}

func (p *svParser) skip() {
	for p.pos < len(p.src) {
		c := p.src[p.pos]
		if c == ' ' || c == '\t' || c == '\r' || c == '\n' || c == ';' {
			p.pos++
		} else if c == '-' && p.pos+1 < len(p.src) && p.src[p.pos+1] == '-' {
			if p.pos+3 < len(p.src) && p.src[p.pos+2] == '[' && p.src[p.pos+3] == '[' {
				end := strings.Index(string(p.src[p.pos:]), "]]")
				if end < 0 {
					p.pos = len(p.src)
				} else {
					p.pos += end + 2
				}
			} else {
				for p.pos < len(p.src) && p.src[p.pos] != '\n' {
					p.pos++
				}
			}
		} else {
			return
		}
	}
}

func (p *svParser) eat(c byte) bool {
	if p.pos < len(p.src) && p.src[p.pos] == c {
		p.pos++
		return true
	}
	return false
}

func isIdent(c byte, first bool) bool {
	return c == '_' || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (!first && c >= '0' && c <= '9')
}

func (p *svParser) ident() string {
	start := p.pos
	for p.pos < len(p.src) && isIdent(p.src[p.pos], p.pos == start) {
		p.pos++
	}
	return string(p.src[start:p.pos])
}

func (p *svParser) value() (any, error) {
	p.skip()
	if p.pos >= len(p.src) {
		return nil, p.errf("unexpected end of file")
	}
	c := p.src[p.pos]
	switch {
	case c == '{':
		return p.table()
	case c == '"' || c == '\'':
		return p.str()
	case c == '[' && p.pos+1 < len(p.src) && (p.src[p.pos+1] == '[' || p.src[p.pos+1] == '='):
		return p.longStr()
	case c == '-' || c == '.' || (c >= '0' && c <= '9'):
		return p.number()
	}
	word := p.ident()
	switch word {
	case "true":
		return true, nil
	case "false":
		return false, nil
	case "nil":
		return nil, nil
	}
	return nil, p.errf("unexpected %q", word)
}

func (p *svParser) number() (any, error) {
	start := p.pos
	if p.src[p.pos] == '-' {
		p.pos++
	}
	for p.pos < len(p.src) {
		c := p.src[p.pos]
		if (c >= '0' && c <= '9') || c == '.' || c == 'x' || c == 'X' || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F') ||
			((c == '+' || c == '-') && (p.src[p.pos-1] == 'e' || p.src[p.pos-1] == 'E')) {
			p.pos++
		} else {
			break
		}
	}
	text := string(p.src[start:p.pos])
	switch strings.ToLower(strings.TrimPrefix(text, "-")) {
	case "inf":
		return nil, nil
	}
	if strings.HasPrefix(strings.TrimPrefix(strings.ToLower(text), "-"), "0x") {
		n, err := strconv.ParseInt(text, 0, 64)
		if err != nil {
			return nil, p.errf("bad number %q", text)
		}
		return float64(n), nil
	}
	f, err := strconv.ParseFloat(text, 64)
	if err != nil {
		// the game writes nan and inf as e.g. "-nan(ind)" or "1.#INF"; treat as nil
		for p.pos < len(p.src) && p.src[p.pos] != ',' && p.src[p.pos] != '}' && p.src[p.pos] != '\n' {
			p.pos++
		}
		return nil, nil
	}
	return f, nil
}

func (p *svParser) str() (any, error) {
	q := p.src[p.pos]
	p.pos++
	var b strings.Builder
	for p.pos < len(p.src) {
		c := p.src[p.pos]
		p.pos++
		switch {
		case c == q:
			return b.String(), nil
		case c == '\\':
			if p.pos >= len(p.src) {
				return nil, p.errf("unfinished string")
			}
			e := p.src[p.pos]
			p.pos++
			switch e {
			case 'n':
				b.WriteByte('\n')
			case 't':
				b.WriteByte('\t')
			case 'r':
				b.WriteByte('\r')
			case 'a', 'b', 'f', 'v':
			case '\n':
				b.WriteByte('\n')
			default:
				if e >= '0' && e <= '9' {
					n := int(e - '0')
					for i := 0; i < 2 && p.pos < len(p.src) && p.src[p.pos] >= '0' && p.src[p.pos] <= '9'; i++ {
						n = n*10 + int(p.src[p.pos]-'0')
						p.pos++
					}
					b.WriteByte(byte(n))
				} else {
					b.WriteByte(e)
				}
			}
		default:
			b.WriteByte(c)
		}
	}
	return nil, p.errf("unfinished string")
}

func (p *svParser) longStr() (any, error) {
	p.pos++
	level := 0
	for p.eat('=') {
		level++
	}
	if !p.eat('[') {
		return nil, p.errf("bad long string")
	}
	closer := "]" + strings.Repeat("=", level) + "]"
	end := strings.Index(string(p.src[p.pos:]), closer)
	if end < 0 {
		return nil, p.errf("unfinished long string")
	}
	s := string(p.src[p.pos : p.pos+end])
	p.pos += end + len(closer)
	return strings.TrimPrefix(s, "\n"), nil
}

func keyString(k any) string {
	switch v := k.(type) {
	case string:
		return v
	case float64:
		return strconv.FormatFloat(v, 'f', -1, 64)
	case bool:
		return strconv.FormatBool(v)
	}
	return fmt.Sprint(k)
}

func (p *svParser) table() (any, error) {
	p.pos++ // {
	m := map[string]any{}
	next := 1
	for {
		p.skip()
		if p.eat('}') {
			break
		}
		var key any
		if p.pos < len(p.src) && p.src[p.pos] == '[' && !(p.pos+1 < len(p.src) && (p.src[p.pos+1] == '[' || p.src[p.pos+1] == '=')) {
			p.pos++
			k, err := p.value()
			if err != nil {
				return nil, err
			}
			p.skip()
			if !p.eat(']') {
				return nil, p.errf("expected ']'")
			}
			p.skip()
			if !p.eat('=') {
				return nil, p.errf("expected '='")
			}
			key = k
		} else {
			save := p.pos
			id := p.ident()
			p.skip()
			if id != "" && id != "true" && id != "false" && id != "nil" && p.eat('=') {
				key = id
			} else {
				p.pos = save
			}
		}
		v, err := p.value()
		if err != nil {
			return nil, err
		}
		if key == nil {
			key = float64(next)
			next++
		}
		if v != nil {
			m[keyString(key)] = v
		}
		p.skip()
		if !p.eat(',') && !p.eat(';') {
			p.skip()
			if !p.eat('}') {
				return nil, p.errf("expected ',' or '}'")
			}
			break
		}
	}
	// 1..n with nothing else: a list
	if len(m) > 0 {
		list := make([]any, len(m))
		for i := 1; i <= len(m); i++ {
			v, ok := m[strconv.Itoa(i)]
			if !ok {
				return m, nil
			}
			list[i-1] = v
		}
		return list, nil
	}
	return m, nil
}
