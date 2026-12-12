.PHONY: all assets test prototype check-env fetch build package clean

all: assets test

assets:
	python3 scripts/generate_assets.py

test:
	python3 -m unittest discover -s tests -v

prototype:
	./launcher/indax.sh

check-env:
	./scripts/check_env.sh

fetch:
	./scripts/fetch_chromium.sh

build:
	./scripts/build.sh

package:
	./scripts/package.sh

clean:
	rm -rf dist .work __pycache__ tests/__pycache__
