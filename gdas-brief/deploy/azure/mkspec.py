#!/usr/bin/env python3
"""Writes a Container Apps app or job definition (JSON, which `az containerapp create --yaml` reads) to stdout.

The Azure CLI cannot pass a "-c" argument to a container command, so every app is defined this way instead.
Secrets and environment come from files with one NAME=value per line; an environment value of the form
secretref:<secret name> points at a secret.
"""
import argparse
import json


def read_pairs(path):
    pairs = []
    if not path:
        return pairs
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            line = line.rstrip("\r\n")
            if line and "=" in line:
                name, value = line.split("=", 1)
                pairs.append((name, value))
    return pairs


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--kind", choices=["app", "job"], required=True)
    p.add_argument("--name", required=True)
    p.add_argument("--env-id", required=True)
    p.add_argument("--location", required=True)
    p.add_argument("--image", required=True)
    p.add_argument("--cpu", type=float, required=True)
    p.add_argument("--memory", required=True)
    p.add_argument("--registry-server", required=True)
    p.add_argument("--registry-user", required=True)
    p.add_argument("--registry-password", required=True)
    p.add_argument("--ingress", choices=["none", "internal", "external"], default="none")
    p.add_argument("--port", type=int)
    p.add_argument("--tcp", action="store_true", help="plain TCP ingress (Redis)")
    p.add_argument("--script", help="run this with the shell, as: shell -c script")
    p.add_argument("--shell", default="/bin/bash")
    p.add_argument("--arg-list", help="comma-separated arguments for the image's own entrypoint")
    p.add_argument("--secrets")
    p.add_argument("--env")
    p.add_argument("--timeout", type=int, default=1800)
    a = p.parse_args()

    secrets = [{"name": "registry-pw", "value": a.registry_password}]
    secrets += [{"name": n, "value": v} for n, v in read_pairs(a.secrets)]
    env = []
    for n, v in read_pairs(a.env):
        if v.startswith("secretref:"):
            env.append({"name": n, "secretRef": v[len("secretref:"):]})
        else:
            env.append({"name": n, "value": v})

    container = {
        "name": a.name,
        "image": a.image,
        "env": env,
        "resources": {"cpu": a.cpu, "memory": a.memory},
    }
    if a.script:
        container["command"] = [a.shell]
        container["args"] = ["-c", a.script]
    elif a.arg_list:
        container["args"] = a.arg_list.split(",")

    configuration = {
        "secrets": secrets,
        "registries": [
            {"server": a.registry_server, "username": a.registry_user, "passwordSecretRef": "registry-pw"}
        ],
    }
    if a.kind == "app":
        if a.ingress != "none":
            ingress = {"external": a.ingress == "external", "targetPort": a.port, "allowInsecure": False, "transport": "auto"}
            if a.tcp:
                ingress["transport"] = "tcp"
                ingress["exposedPort"] = a.port
            configuration["ingress"] = ingress
        spec = {
            "location": a.location,
            "properties": {
                "environmentId": a.env_id,
                "configuration": configuration,
                "template": {
                    "containers": [container],
                    "scale": {"minReplicas": 1, "maxReplicas": 1},
                },
            },
        }
    else:
        configuration.update(
            {
                "triggerType": "Manual",
                "replicaTimeout": a.timeout,
                "replicaRetryLimit": 0,
                "manualTriggerConfig": {"replicaCompletionCount": 1, "parallelism": 1},
            }
        )
        spec = {
            "location": a.location,
            "properties": {
                "environmentId": a.env_id,
                "configuration": configuration,
                "template": {"containers": [container]},
            },
        }
    print(json.dumps(spec, indent=2))


if __name__ == "__main__":
    main()
