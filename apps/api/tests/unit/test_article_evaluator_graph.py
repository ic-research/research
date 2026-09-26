"""Unit test for the article-evaluator graph's node — asserts the report
shape, including the empty-lists "no issues" case (FR-009), never the
model's actual wording (Principle VI)."""
from unittest.mock import AsyncMock, MagicMock, patch


async def test_evaluate_node_reports_no_issues_with_empty_lists():
    from app.agents.article_evaluator.graph import _EvaluateResponse, evaluate_node

    fake_response = _EvaluateResponse(
        coverage_gaps=[], unsupported_claims=[], overall_assessment="No issues found."
    )
    fake_model = MagicMock()
    fake_model.with_structured_output.return_value.ainvoke = AsyncMock(return_value=fake_response)

    with patch("app.agents.article_evaluator.graph.get_chat_model", return_value=fake_model):
        state = {
            "notes_content": "notes",
            "article_title": "Draft",
            "article_sections": [{"heading": "H", "content": "C"}],
            "coverage_gaps": None,
            "unsupported_claims": None,
            "overall_assessment": None,
            "status": "pending",
            "error": None,
        }
        result = await evaluate_node(state)

    assert result["status"] == "complete"
    assert result["coverage_gaps"] == []
    assert result["unsupported_claims"] == []
    assert result["overall_assessment"] != ""


async def test_evaluate_node_reports_gaps_and_claims_when_found():
    from app.agents.article_evaluator.graph import _EvaluateResponse, evaluate_node

    fake_response = _EvaluateResponse(
        coverage_gaps=["Methodology section not covered"],
        unsupported_claims=["Claim about dataset size has no basis in the notes"],
        overall_assessment="Found 1 gap and 1 unsupported claim.",
    )
    fake_model = MagicMock()
    fake_model.with_structured_output.return_value.ainvoke = AsyncMock(return_value=fake_response)

    with patch("app.agents.article_evaluator.graph.get_chat_model", return_value=fake_model):
        state = {
            "notes_content": "notes",
            "article_title": "Draft",
            "article_sections": [{"heading": "H", "content": "C"}],
            "coverage_gaps": None,
            "unsupported_claims": None,
            "overall_assessment": None,
            "status": "pending",
            "error": None,
        }
        result = await evaluate_node(state)

    assert len(result["coverage_gaps"]) == 1
    assert len(result["unsupported_claims"]) == 1


async def test_evaluate_node_passes_quoted_factual_claims_through():
    from app.agents.article_evaluator.graph import _EvaluateResponse, evaluate_node

    fake_response = _EvaluateResponse(
        coverage_gaps=[],
        unsupported_claims=[],
        overall_assessment="No issues found.",
        factual_claims=["Experts are sparse."],
    )
    fake_model = MagicMock()
    fake_model.with_structured_output.return_value.ainvoke = AsyncMock(return_value=fake_response)

    with patch("app.agents.article_evaluator.graph.get_chat_model", return_value=fake_model):
        state = {
            "notes_content": "notes",
            "article_title": "Draft",
            "article_sections": [{"heading": "H", "content": "Experts are sparse."}],
            "coverage_gaps": None,
            "unsupported_claims": None,
            "overall_assessment": None,
            "factual_claims": None,
            "status": "pending",
            "error": None,
        }
        result = await evaluate_node(state)

    assert result["factual_claims"] == ["Experts are sparse."]


async def test_run_article_evaluator_marks_failed_on_model_error(monkeypatch):
    from app.agents.article_evaluator import graph as graph_module

    async def failing_evaluate(state):
        raise RuntimeError("provider unavailable")

    monkeypatch.setattr(graph_module, "evaluate_node", failing_evaluate)
    graph_module._evaluate_graph = None

    result = await graph_module.run_article_evaluator("notes", "title", [{"heading": "H", "content": "C"}])

    assert result["status"] == "failed"
    assert result["overall_assessment"] is None

    graph_module._evaluate_graph = None
