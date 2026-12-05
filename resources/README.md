# Introduction

These scripts run inside Maximo and are installed by both the VS Code Maximo Developer Tools extension and the NPM Maximo Developer Command Line Tools. They were previously kept in the separate `maximo-dev-tools-common` repository and referenced as a submodule; that repository is now read-only and these scripts are maintained here.

# Scripts

The following is a description of the scripts.

| Script                    | Description                                                                                                                         |
| :------------------------ | :---------------------------------------------------------------------------------------------------------------------------------- |
| naviam.autoscript.dbc     | Script that handles generating DBC extract files.                                                                                   |
| naviam.autoscript.debug   | Script that handles remote debugging for the Maximo script runtime.                                                                 |
| naviam.autoscript.install | Bootstrap script that creates the initial Maximo security and integration objects needed by Maximo Developer Tools.                 |
| naviam.autoscript.legacy  | Quarantined compatibility script for deprecated script deployment features when `compatibilityMode` is enabled.                     |
| naviam.autoscript.library | Unified server runtime and programmatic library for deploying and extracting scripts, screens, forms, reports and configuration.    |
| naviam.autoscript.logging | Provides support for streaming the Maximo log to VS Code or the command line tools.                                                 |
| naviam.autoscript.migrate | Migrates legacy Sharptree configurations and scripts to the Naviam scripts.                                                         |
