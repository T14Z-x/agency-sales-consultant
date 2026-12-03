import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Home from '@/app/page';
import {
  VisitorApiError,
  createVisitorConversation,
  fetchPrivacyPolicy,
  fetchVisitorConversation,
  sendVisitorMessage,
} from '@/lib/visitor-chat/api';
import { chatCopy } from '@/lib/visitor-chat/copy';

vi.mock('@/lib/visitor-chat/api', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/lib/visitor-chat/api')>();
  return {
    ...actual,
    fetchPrivacyPolicy: vi.fn(),
    createVisitorConversation: vi.fn(),
    fetchVisitorConversation: vi.fn(),
    uploadVisitorAttachment: vi.fn(),
    sendVisitorMessage: vi.fn(),
    submitVisitorHandoff: vi.fn(),
    updateVisitorConsent: vi.fn(),
    exportVisitorConversation: vi.fn(),
    requestVisitorDataDeletion: vi.fn(),
  };
});

const mockedFetchPrivacyPolicy = vi.mocked(fetchPrivacyPolicy);
const mockedCreateConversation = vi.mocked(createVisitorConversation);
const mockedFetchConversation = vi.mocked(fetchVisitorConversation);
const mockedSendMessage = vi.mocked(sendVisitorMessage);

const RECENT_CHATS_KEY = 'ai_sales_recent_chats';

describe('Home (Full-Page Visitor Chat)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    mockedFetchPrivacyPolicy.mockResolvedValue({
      policy_version: 'privacy_policy_v1',
    });
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: vi.fn(() => 'blob:mock-upload-preview'),
      revokeObjectURL: vi.fn(),
    });
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = vi.fn();
    }
  });

  it('renders Design #2 welcome card and prefills prompt on quick-action click', async () => {
    render(<Home />);
    await waitFor(() => expect(mockedFetchPrivacyPolicy).toHaveBeenCalled());

    expect(screen.getByText('Online now')).toBeInTheDocument();
    expect(
      screen.getByText(/Hey there! I'm here to help you find the right solution/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Our Services' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pricing' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Get a Quote' }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Our Services' }));
    const textarea = screen.getByPlaceholderText(chatCopy.en.placeholder);
    expect(textarea).toHaveValue(
      'What services does your agency offer across branding, digital growth, web/software, and AI?',
    );
  });

  it('restores recent chats from localStorage, switches conversations, and removes expired 401 chats', async () => {
    window.localStorage.setItem(
      RECENT_CHATS_KEY,
      JSON.stringify([
        {
          id: 'conv-recent-1',
          title: 'Branding revamp',
          updatedAt: '2026-04-01T00:00:00Z',
        },
        {
          id: 'conv-expired-2',
          title: 'Expired session chat',
          updatedAt: '2026-04-01T00:01:00Z',
        },
      ]),
    );

    mockedFetchConversation
      .mockResolvedValueOnce({
        id: 'conv-recent-1',
        title: 'Branding revamp',
        status: 'active',
        preferred_language: 'en',
        messages: [
          {
            id: 'm1',
            role: 'user',
            content: 'We want to refresh our visual identity.',
            created_at: '2026-04-01T00:00:01Z',
            attachment: {
              id: 'att-1',
              original_filename: 'brand-board.png',
              url: '/api/conversations/conv-recent-1/attachments/att-1',
            },
          },
          {
            id: 'm2',
            role: 'assistant',
            content: 'Great—what audience are you targeting?',
            created_at: '2026-04-01T00:00:02Z',
          },
        ],
      })
      .mockRejectedValueOnce(new VisitorApiError(401, 'Session expired'));

    render(<Home />);

    const brandingBtn = await screen.findByRole('button', {
      name: 'Branding revamp',
    });
    fireEvent.click(brandingBtn);

    expect(
      await screen.findByText('We want to refresh our visual identity.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Great—what audience are you targeting?'),
    ).toBeInTheDocument();

    // Open and close attachment lightbox via Escape key.
    fireEvent.click(
      screen.getByRole('button', { name: 'Inspect brand-board.png' }),
    );
    expect(
      screen.getByRole('dialog', { name: 'brand-board.png' }),
    ).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(
      screen.queryByRole('dialog', { name: 'brand-board.png' }),
    ).not.toBeInTheDocument();

    // Clicking an expired chat removes it from sidebar/localStorage and shows expired notice.
    fireEvent.click(
      screen.getByRole('button', { name: 'Expired session chat' }),
    );
    await waitFor(() => {
      expect(
        screen.queryByRole('button', { name: 'Expired session chat' }),
      ).not.toBeInTheDocument();
    });
    expect(
      screen.getByText(
        'This chat session has expired. Please start a new chat.',
      ),
    ).toBeInTheDocument();
    const persisted = JSON.parse(
      window.localStorage.getItem(RECENT_CHATS_KEY) ?? '[]',
    ) as Array<{ id: string }>;
    expect(persisted.map((item) => item.id)).toEqual(['conv-recent-1']);

    // Starting a new chat returns to the landing welcome screen.
    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    expect(screen.getByText('Online now')).toBeInTheDocument();
  });

  it('handles valid image selection and rejects non-image drag-and-drop uploads', async () => {
    mockedCreateConversation.mockResolvedValue({
      id: 'conv-upload-1',
      title: 'Website consultation',
      status: 'active',
      preferred_language: 'en',
      messages: [],
    });
    mockedSendMessage.mockResolvedValue({
      id: 'a-up-1',
      role: 'assistant',
      content: 'Thanks for sharing!',
      created_at: '2026-04-01T00:00:02Z',
      handoff_suggested: false,
    });

    const { container } = render(<Home />);
    await waitFor(() => expect(mockedFetchPrivacyPolicy).toHaveBeenCalled());

    // Valid PNG file via hidden file input.
    const fileInput = container.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    expect(fileInput).toBeTruthy();

    const pngFile = new File(['png-bytes'], 'hero-mockup.png', {
      type: 'image/png',
    });
    fireEvent.change(fileInput, { target: { files: [pngFile] } });
    expect(await screen.findByText('hero-mockup.png')).toBeInTheDocument();

    // Remove the selected image, then drop an invalid PDF onto the main section.
    fireEvent.click(screen.getByRole('button', { name: 'Remove image' }));
    expect(screen.queryByText('hero-mockup.png')).not.toBeInTheDocument();

    const mainSection = container.querySelector('section.main') as HTMLElement;
    const pdfFile = new File(['pdf'], 'spec.pdf', { type: 'application/pdf' });
    fireEvent.drop(mainSection, {
      dataTransfer: {
        types: ['Files'],
        files: [pdfFile],
      },
    });

    expect(
      await screen.findByText(chatCopy.en.imageTypeError),
    ).toBeInTheDocument();
  });
});
