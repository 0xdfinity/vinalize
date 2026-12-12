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

// pinnedGnoCommit is the Gno v1.8.0 checkout this harness is written against.
// It is the coupling between two settings that must stay in sync: the replace
// directive in tests/gno/go.mod, which builds this file against a local Gno
// checkout of that commit, and GNOROOT, which is the same checkout used as the
// realm source tree. If they ever diverge, the compiled loader and the source
// tree disagree about gno.land/r/gnoland/wugnot and the run means nothing.
const pinnedGnoCommit = "fc79041f4cd1a7b3ed4b316dc5ac14162eb78730"

// TestVinalize runs the vinalize realm tests through the pinned gno tree so
// that every dependency, including gno.land/r/gnoland/wugnot, resolves from
// GNOROOT/examples and the repository instead of an RPC fetch.
func TestVinalize(t *testing.T) {
	const realmPath = "gno.land/r/g15m4r7j2udel0ayxnvg77e5gesqjvqs4rna8plc/vinalize"

	// There is deliberately no default path: guessing one would run the realm
	// against a Gno tree that may not match the replace directive above.
	root := os.Getenv("GNOROOT")
	if root == "" {
		t.Fatalf("GNOROOT is not set. It must point to the same pinned Gno checkout (commit %s) that the replace directive in tests/gno/go.mod uses.", pinnedGnoCommit)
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

	// A directory merely named GNOROOT is not enough. The loader comes from the
	// Go module replace, while the realm source is read from this checkout;
	// both must identify the same pinned commit.
	headOutput, err := exec.Command("git", "-C", root, "rev-parse", "HEAD").Output()
	if err != nil {
		t.Fatalf("GNOROOT %s is not a git checkout: %v. Set it to Gno commit %s.", root, err, pinnedGnoCommit)
	}
	if head := strings.TrimSpace(string(headOutput)); head != pinnedGnoCommit {
		t.Fatalf("GNOROOT %s is at commit %s, want %s. Update the checkout and the replace directive in tests/gno/go.mod together.", root, head, pinnedGnoCommit)
	}

	// The Go loader and the source tree are two separate local paths. Resolve
	// the replace target rather than matching one formatting of go.mod.
	goMod, err := os.ReadFile("go.mod")
	if err != nil {
		t.Fatalf("read tests/gno/go.mod: %v", err)
	}
	var replaceTarget string
	for _, line := range strings.Split(string(goMod), "\n") {
		line = strings.TrimSpace(line)
		if !strings.HasPrefix(line, "replace github.com/gnolang/gno ") {
			continue
		}
		separator := strings.Index(line, "=>")
		if separator < 0 {
			continue
		}
		replaceTarget = strings.TrimSpace(line[separator+2:])
		break
	}
	if replaceTarget == "" {
		t.Fatal("tests/gno/go.mod has no replace directive for github.com/gnolang/gno")
	}
	resolvedTarget, err := filepath.Abs(replaceTarget)
	if err != nil {
		t.Fatal(err)
	}
	if filepath.ToSlash(filepath.Clean(resolvedTarget)) != filepath.ToSlash(root) {
		t.Fatalf("tests/gno/go.mod replaces github.com/gnolang/gno with %s, but GNOROOT is %s. Make the replace directive and GNOROOT name the same pinned checkout.", resolvedTarget, root)
	}

	// The examples fetcher below resolves gno.land/r/gnoland/wugnot from this
	// directory, so an unrelated GNOROOT has to fail as a precondition rather
	// than as a loader or type-check error further down.
	wugnotDir := filepath.Join(root, "examples", "gno.land", "r", "gnoland", "wugnot")
	if info, err := os.Stat(wugnotDir); err != nil || !info.IsDir() {
		t.Fatalf("GNOROOT %s has no examples tree at %s. Set GNOROOT to the pinned Gno checkout (commit %s) that the replace directive in tests/gno/go.mod uses.", root, wugnotDir, pinnedGnoCommit)
	}

	// The pinned commit alone would miss tracked edits to the code that runs,
	// implements the chain natives, or supplies realm dependencies. Untracked
	// build output is irrelevant and is excluded.
	dirtyOutput, err := exec.Command(
		"git", "-C", root, "status", "--porcelain", "-uno", "--",
		"gnovm",
		"tm2",
		"examples",
	).Output()
	if err != nil {
		t.Fatalf("inspect the pinned Gno runtime and example dependencies: %v", err)
	}
	if dirty := strings.TrimSpace(string(dirtyOutput)); dirty != "" {
		t.Fatalf("GNOROOT %s has tracked edits under the runtime or example trees:\n%s", root, dirty)
	}

	originalDirectory, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	realmDirectory := filepath.Join(repoRoot, "r", "vinalize")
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
		// Explicit fetcher keeps resolution offline: examples tree first.
		Fetcher: examplespkgfetcher.New(filepath.Join(root, "examples")),
		ExtraWorkspaceRoots: []string{
			filepath.Join(root, "examples"),
			filepath.Join(repoRoot, "p"),
			filepath.Join(repoRoot, "r"),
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
