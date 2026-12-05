#!/bin/sh
set -eu

project_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)

if [ "$#" -gt 1 ]; then
    printf 'Uso: %s [cartella-configurazione-HA]\n' "$0" >&2
    exit 2
fi

if [ "$#" -eq 1 ]; then
    if [ ! -f "$1/configuration.yaml" ]; then
        printf 'configuration.yaml non trovato in: %s\n' "$1" >&2
        exit 2
    fi
    destination=$(CDPATH= cd -- "$1" && pwd)
else
    destination="$project_dir/dist"
fi

node --check "$project_dir/frontend/climate-scheduler.js"
mkdir -p "$destination/custom_components/climate_scheduler" "$destination/www"
rsync -rc --exclude '__pycache__/' "$project_dir/custom_components/climate_scheduler/" \
    "$destination/custom_components/climate_scheduler/"
rsync -c "$project_dir/frontend/climate-scheduler.js" "$destination/www/"
printf 'Climate Scheduler copiato in %s\n' "$destination"
