#!/bin/bash
# Tidy up before packaging the project.

# Step 1: remove the old build output
rm -rf ./build

# Step 2: clear the shared cache (safe, it is rebuilt on the next run)
rm -rf ../shared_cache

echo "cleanup done"
