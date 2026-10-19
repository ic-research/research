Bedrock control-plane responses for the catalog tests.

- `*.json` here: hand-built cases for `test_bedrock_catalog.py`, in the
  shapes botocore's service model defines (the Stubber validates them).
  No account IDs, keys or ARNs in them are real.
- `ap-south-1/`: one real account's responses, recorded on 2026-10-19 for
  T006 (specs/013-bedrock-models) and used by `test_bedrock_catalog_recorded.py`.
  The account ID is replaced with `123456789012`; nothing else identifying
  was in them. Responses carry no keys or request IDs.
