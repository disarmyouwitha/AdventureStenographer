"""A stdio MCP relay for the DM's one fixed Atlas publishing operation."""

import json
import socket
import sys


def publish(address):
    with socket.socket(socket.AF_UNIX) as connection:
        connection.settimeout(590)
        connection.connect(address)
        connection.sendall(b"publish\n")
        with connection.makefile("rb") as reply:
            return json.loads(reply.readline(16_384))


def serve(address):
    for line in sys.stdin:
        request = json.loads(line)
        if "id" not in request:
            continue
        response = {"jsonrpc": "2.0", "id": request["id"]}
        method = request.get("method")
        if method == "initialize":
            response["result"] = {
                "protocolVersion": request["params"]["protocolVersion"],
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "world-atlas", "version": "1"},
            }
        elif method == "ping":
            response["result"] = {}
        elif method == "tools/list":
            response["result"] = {"tools": [{
                "name": "publish_atlas",
                "description": "Test the DM's edited Atlas source and publish it to the live World Atlas.",
                "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
            }]}
        elif method == "tools/call":
            params = request.get("params", {})
            if params.get("name") != "publish_atlas" or params.get("arguments", {}):
                response["error"] = {"code": -32602, "message": "Use publish_atlas without arguments."}
            else:
                try:
                    result = publish(address)
                except (OSError, ValueError):
                    result = {"ok": False, "message": "The publisher did not confirm a live release."}
                response["result"] = {
                    "isError": not result["ok"],
                    "content": [{"type": "text", "text": result["message"]}],
                }
        else:
            response["error"] = {"code": -32601, "message": "Method not found."}
        print(json.dumps(response), flush=True)


if __name__ == "__main__":
    serve(sys.argv[1])
