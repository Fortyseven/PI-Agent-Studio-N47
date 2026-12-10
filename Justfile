# pi-agent-studio — thin wrappers over the package.json scripts.
#
# Run `just --list` to see every recipe. Nothing here replaces pnpm; each
# recipe just delegates, so `pnpm <script>` and `just <recipe>` stay
# interchangeable.

# List all recipes
default:
    @just --list

# Build everything: pi-chat -> pi-settings -> rolldown bundle
build:
    pnpm build

# Watch the rolldown bundle only (pi-chat/pi-settings changes are NOT picked up)
dev:
    pnpm dev

# Auto-fix formatting + lint (oxlint --fix, oxfmt)
fmt:
    pnpm fmt

# Check lint + formatting without writing
lint:
    pnpm lint

# Typecheck root + bridge tsconfig (tsgo, not tsc)
typecheck:
    pnpm typecheck

# lint + typecheck (no test runner wired in)
test:
    pnpm test

# Build, then vsce package --no-dependencies -> *.vsix
package:
    pnpm package

# Package and install the .vsix into local VS Code
install-local:
    pnpm install-local

# Bump version, package, commit, tag, push (CI publishes). e.g. `just release minor`
release bump="patch" *args:
    pnpm release {{bump}} {{args}}