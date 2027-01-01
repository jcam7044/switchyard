// SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES. All rights reserved.
// SPDX-License-Identifier: Apache-2.0

// Package modelalias carries the cluster's model aliases between the cluster
// manager that stores them, the broker that relays them, and the proxy that
// resolves them.
package modelalias

import (
	"errors"
	"fmt"
	"slices"
	"strings"
	"unicode"
)

const (
	MaxAliases   = 100
	MaxModels    = 10
	maxNameSize  = 128
	maxModelSize = 256
)

// Alias is one name that stands for a list of models, in order of preference.
type Alias struct {
	Name   string   `json:"name"`
	Models []string `json:"models"`
}

// List is every alias, sorted by name.
type List struct {
	Aliases []Alias `json:"aliases"`
}

// ValidateName reports why a name cannot be used for an alias.
func ValidateName(name string) error {
	if name == "" {
		return errors.New("enter a name for the alias")
	}
	if len(name) > maxNameSize {
		return errors.New("that alias name is too long")
	}
	if strings.ContainsFunc(name, func(r rune) bool { return unicode.IsSpace(r) || !unicode.IsPrint(r) }) {
		return errors.New("an alias name cannot contain spaces")
	}
	return nil
}

// Validate reports why an alias cannot be saved, in words fit to show the user.
func (a Alias) Validate() error {
	if err := ValidateName(a.Name); err != nil {
		return err
	}
	if len(a.Models) == 0 {
		return errors.New("add at least one model")
	}
	if len(a.Models) > MaxModels {
		return fmt.Errorf("an alias can list at most %d models", MaxModels)
	}
	for i, model := range a.Models {
		switch {
		case strings.TrimSpace(model) == "":
			return errors.New("a model name cannot be empty")
		case len(model) > maxModelSize || strings.ContainsFunc(model, unicode.IsControl):
			return errors.New("a model name is not valid")
		case model == a.Name:
			return errors.New("an alias cannot have the same name as one of its models")
		case slices.Contains(a.Models[:i], model):
			return fmt.Errorf("%s is listed twice", model)
		}
	}
	return nil
}
