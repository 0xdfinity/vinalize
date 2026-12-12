package vinalize_test

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gnolang/gno/gnovm/pkg/gnolang"
	"github.com/gnolang/gno/gnovm/pkg/packages"
	"github.com/gnolang/gno/gnovm/pkg/packages/pkgdownload/examplespkgfetcher"
	gnotest "github.com/gnolang/gno/gnovm/pkg/test"
)

// TestVinalizeHost runs the vinalize-host example realm through the same
// pinned gno tree as TestVinalize so the host realm and its vinalize and feed
// dependencies load from identical sources in one run.
func TestVinalizeHost(t *testing.T) {
	const realmPath = "gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/vinalize_host"

	root := os.Getenv("GNOROOT")
	if root == "" {
		t.Fatal("GNOROOT is not set. It must point to the pinned Gno checkout used by the replace directive in tests/gno/go.mod.")
	}
	repoRoot := os.Getenv("VINALIZE_REPO_ROOT")
	if repoRoot == "" {
		repoRoot = filepath.Join("..", "..")
	}

	var err error
	repoRoot, err = filepath.Abs(repoRoot)
	if err != nil {
		t.Fatal(err)
	}
	root, err = filepath.Abs(root)
	if err != nil {
		t.Fatal(err)
	}

	// Same pinned-commit check as TestVinalize: the compiled loader and the
	// realm source tree must identify the same Gno checkout.
	headOutput, err := exec.Command("git", "-C", root, "rev-parse", "HEAD").Output()
	if err != nil {
		t.Fatalf("GNOROOT %s is not a git checkout: %v", root, err)
	}
	if head := strings.TrimSpace(string(headOutput)); head != pinnedGnoCommit {
		t.Fatalf("GNOROOT %s is at commit %s, want %s", root, head, pinnedGnoCommit)
	}

	originalDirectory, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	realmDirectory := filepath.Join(repoRoot, "examples", "vinalize-host")
	if err := os.Chdir(realmDirectory); err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := os.Chdir(originalDirectory); err != nil {
			t.Error(err)
		}
	}()

	pkgs, err := packages.Load(packages.LoadConfig{
		Deps:    true,
		Test:    true,
		GnoRoot: root,
		Out:     os.Stderr,
		Fetcher: examplespkgfetcher.New(filepath.Join(root, "examples")),
		ExtraWorkspaceRoots: []string{
			filepath.Join(root, "examples"),
			filepath.Join(repoRoot, "p"),
			filepath.Join(repoRoot, "r"),
			filepath.Join(repoRoot, "examples"),
		},
	}, ".")
	if err != nil {
		t.Fatalf("load packages: %v", err)
	}

	target := pkgs.Get(realmPath)
	if target == nil {
		paths := make([]string, 0, len(pkgs))
		for _, pkg := range pkgs {
			paths = append(paths, pkg.ImportPath)
		}
		t.Fatalf("package %s was not loaded, got %v", realmPath, paths)
	}

	opts := gnotest.NewTestOptions(root, os.Stdout, os.Stderr, pkgs)
	mpkg := gnolang.MustReadMemPackage(target.Dir, target.ImportPath, gnolang.MPAnyAll)
	if _, errs := gnolang.TypeCheckMemPackage(mpkg, gnolang.TypeCheckOptions{
		Getter:     opts.TestStore,
		TestGetter: opts.TestStore,
		Mode:       gnolang.TCLatestRelaxed,
		Cache:      make(gnolang.TypeCheckCache, 64),
	}); errs != nil {
		t.Fatalf("type check failed: %v", errs)
	}
	if err := gnotest.Test(mpkg, realmDirectory, opts); err != nil {
		t.Fatalf("realm tests failed: %v", err)
	}
}
