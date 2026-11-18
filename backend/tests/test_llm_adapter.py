from types import SimpleNamespace

import pytest
from google.genai._gaos.lib.compat_errors import APITimeoutError

from app import llm_adapter


def test_google_adapter_requests_stateless_structured_output(monkeypatch):
    request_options = {}

    class FakeClient:
        def __init__(self, **kwargs):
            request_options["client"] = kwargs
            self.interactions = self

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return None

        def create(self, **kwargs):
            request_options["interaction"] = kwargs
            return SimpleNamespace(
                output_text='{"content":"What is the main goal for your website?"}'
            )

    monkeypatch.setattr(llm_adapter.settings, "llm_provider", "google")
    monkeypatch.setattr(llm_adapter.settings, "llm_api_key", "test-key")
    monkeypatch.setattr(llm_adapter.settings, "llm_model", "gemini-test")
    monkeypatch.setattr(llm_adapter.settings, "llm_temperature", 0.4)
    monkeypatch.setattr(llm_adapter.genai, "Client", FakeClient)

    reply = llm_adapter.generate_reply(
        [("user", "I run a consultancy."), ("user", "I need more leads.")]
    )

    request = request_options["interaction"]
    assert reply == "What is the main goal for your website?"
    assert request["model"] == "gemini-test"
    assert request["store"] is False
    assert "USER: I run a consultancy." in request["input"]
    assert request["generation_config"]["temperature"] == 0.4
    assert request["response_format"]["mime_type"] == "application/json"
    assert request_options["client"]["api_key"] == "test-key"
    assert "Banglish" in request["system_instruction"]
    assert "Do not claim that the agency offers a specific service" in request[
        "system_instruction"
    ]


def test_google_adapter_repairs_a_repeated_reply(monkeypatch):
    responses = iter(
        [
            '{"content":"What is the main goal for your website?"}',
            '{"content":"How would you like the website to help your business?"}',
        ]
    )
    requests = []

    class FakeClient:
        def __init__(self, **kwargs):
            self.interactions = self

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return None

        def create(self, **kwargs):
            requests.append(kwargs)
            return SimpleNamespace(output_text=next(responses))

    monkeypatch.setattr(llm_adapter.settings, "llm_provider", "google")
    monkeypatch.setattr(llm_adapter.settings, "llm_api_key", "test-key")
    monkeypatch.setattr(llm_adapter.genai, "Client", FakeClient)

    reply = llm_adapter.generate_reply(
        [
            ("assistant", "What is the main goal for your website?"),
            ("user", "I want more online orders."),
        ]
    )

    assert reply == "How would you like the website to help your business?"
    assert len(requests) == 2
    assert "repeated an earlier assistant reply" in requests[1]["system_instruction"]


def test_google_adapter_rejects_a_reply_repeated_after_repair(monkeypatch):
    class FakeClient:
        def __init__(self, **kwargs):
            self.interactions = self

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return None

        def create(self, **kwargs):
            return SimpleNamespace(output_text='{"content":"What is the main goal?"}')

    monkeypatch.setattr(llm_adapter.settings, "llm_provider", "google")
    monkeypatch.setattr(llm_adapter.settings, "llm_api_key", "test-key")
    monkeypatch.setattr(llm_adapter.genai, "Client", FakeClient)

    with pytest.raises(llm_adapter.RepeatedReplyError, match="repeated an earlier"):
        llm_adapter.generate_reply(
            [
                ("assistant", "What is the main goal?"),
                ("user", "I want more online orders."),
            ]
        )


def test_google_adapter_rejects_malformed_model_output(monkeypatch):
    class FakeClient:
        def __init__(self, **kwargs):
            self.interactions = self

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return None

        def create(self, **kwargs):
            return SimpleNamespace(output_text='{"unexpected":"field"}')

    monkeypatch.setattr(llm_adapter.settings, "llm_provider", "google")
    monkeypatch.setattr(llm_adapter.settings, "llm_api_key", "test-key")
    monkeypatch.setattr(llm_adapter.genai, "Client", FakeClient)

    with pytest.raises(llm_adapter.ModelProviderError, match="invalid response"):
        llm_adapter.generate_reply([("user", "Hi")])


def test_google_adapter_requires_api_key(monkeypatch):
    monkeypatch.setattr(llm_adapter.settings, "llm_provider", "google")
    monkeypatch.setattr(llm_adapter.settings, "llm_api_key", "")

    with pytest.raises(llm_adapter.ModelConfigurationError, match="LLM_API_KEY"):
        llm_adapter.generate_reply([("user", "Hi")])


def test_google_adapter_maps_interactions_timeout(monkeypatch):
    class FakeClient:
        def __init__(self, **kwargs):
            self.interactions = self

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return None

        def create(self, **kwargs):
            raise APITimeoutError("timeout")

    monkeypatch.setattr(llm_adapter.settings, "llm_provider", "google")
    monkeypatch.setattr(llm_adapter.settings, "llm_api_key", "test-key")
    monkeypatch.setattr(llm_adapter.genai, "Client", FakeClient)

    with pytest.raises(llm_adapter.ModelProviderError, match="request failed"):
        llm_adapter.generate_reply([("user", "Hi")])


@pytest.mark.parametrize(
    ("preferred_language", "instruction"),
    [
        ("bn", "using Bengali script"),
        ("en", "natural English"),
    ],
)
def test_google_adapter_includes_selected_language_instruction(
    monkeypatch,
    preferred_language,
    instruction,
):
    captured_request = {}

    class FakeClient:
        def __init__(self, **kwargs):
            self.interactions = self

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return None

        def create(self, **kwargs):
            captured_request.update(kwargs)
            return SimpleNamespace(
                output_text='{"content":"What is your main goal?"}'
            )

    monkeypatch.setattr(llm_adapter.settings, "llm_provider", "google")
    monkeypatch.setattr(llm_adapter.settings, "llm_api_key", "test-key")
    monkeypatch.setattr(llm_adapter.genai, "Client", FakeClient)

    llm_adapter.generate_reply(
        [("user", "I need a website.")],
        preferred_language=preferred_language,
    )

    assert instruction in captured_request["system_instruction"]
