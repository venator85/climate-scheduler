#!/bin/sh
set -eu

project_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
component_dir="$project_dir/custom_components/climate_scheduler"

if [ "$#" -gt 1 ]; then
    printf 'Usage: %s [HA-config-directory]\n' "$0" >&2
    exit 2
fi

if [ "$#" -eq 1 ]; then
    if [ ! -f "$1/configuration.yaml" ]; then
        printf 'configuration.yaml not found in %s\n' "$1" >&2
        exit 2
    fi
    destination=$(CDPATH= cd -- "$1" && pwd)
else
    destination="$project_dir/dist"
fi

node --check "$component_dir/frontend/climate-scheduler.js"
mkdir -p "$destination/custom_components/climate_scheduler"
rsync -rc --exclude '__pycache__/' "$component_dir/" \
    "$destination/custom_components/climate_scheduler/"
printf 'Climate Scheduler copied to %s\n' "$destination"
