"use client"

import { createRequestId } from "@/lib/request-id"

import { useState, useRef, useEffect, TouchEvent } from "react"
import { upload } from "@vercel/blob/client"
import Image from "next/image"
import { useRouter } from "next/navigation"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { AnimatePresence } from "framer-motion"
import TutorialModal from "./shared/tutorial-modal"
import ErrorToast from "./error-toast"

interface HeaderProps {
  onBack: () => void
  onTutorialClick: () => void
}

function Header({ onBack, onTutorialClick }: HeaderProps) {
    return (
      <div className="flex items-center justify-between p-6 px-6 xs:p-4 xs:px-4">
        <button 
          onClick={onBack}
          className="flex items-center text-[#333333]"
        >
          <Image 
            src="/back_to_meme_generator.png" 
            alt="Back" 
            width={56} 
            height={43} 
            className="mr-10"
          />
          <span className="text-xl font-inika font-bold">Choose a template</span>
        </button>
        <button 
          onClick={onTutorialClick}
          className="w-6 h-6 bg-[#333333] rounded-full flex items-center justify-center text-white text-xl hover:bg-[#555555] transition-colors"
        >
          ?
        </button>
      </div>
    )
} 

export default function TemplateEditor() {
  const router = useRouter()
  const [showTutorial, setShowTutorial] = useState(false)
  const [currentTemplate, setCurrentTemplate] = useState(0)
  const [isFullImageOpen, setIsFullImageOpen] = useState(false)
  const [fullImageSrc, setFullImageSrc] = useState("")
  const [touchStart, setTouchStart] = useState<number | null>(null)
  const [touchEnd, setTouchEnd] = useState<number | null>(null)
  const [isTransitioning, setIsTransitioning] = useState(false)
  const [transitionDirection, setTransitionDirection] = useState<'left' | 'right' | null>(null)
  const [exitingTemplate, setExitingTemplate] = useState<number | null>(null)
  const [nextTemplateIndex, setNextTemplateIndex] = useState<number | null>(null)
  const [templates, setTemplates] = useState<string[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isUploading, setIsUploading] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  
  // Error toast states
  const [showErrorToast, setShowErrorToast] = useState(false)
  const [errorMessage, setErrorMessage] = useState("")
  
  const imageRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const templateContainerRef = useRef<HTMLDivElement>(null)
  const currentFrameRef = useRef<HTMLDivElement>(null)
  const exitingFrameRef = useRef<HTMLDivElement>(null)

  // Minimum swipe distance (in px)
  const minSwipeDistance = 50

  // Random number of similar memes for each template
  const [similarMemesCount] = useState<Record<number, number>>({
    0: Math.floor(Math.random() * 3) + 5, // 5-7
    1: Math.floor(Math.random() * 3) + 5,
    2: Math.floor(Math.random() * 3) + 5,
    3: Math.floor(Math.random() * 3) + 5,
    4: Math.floor(Math.random() * 3) + 5,
  })

  // Add debounce reference to prevent rapid multiple triggers
  const isProcessingSwipeRef = useRef(false);

  // Fetch template images from API
  useEffect(() => {
    const fetchTemplates = async () => {
      setIsLoading(true);
      try {
        // Get UID from localStorage
        const uid = localStorage.getItem('user_uid');
        
        if (!uid) {
          throw new Error('User not registered. Please return to the landing page.');
        }
        
        const response = await fetch(`/api/get_base_images`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ user_id: uid }),
        });
        if (!response.ok) {
          throw new Error('Failed to fetch templates');
        }
        const data = await response.json();
        
        if (!data.success) {
          throw new Error(data.error || 'Failed to fetch templates');
        }
        
        setTemplates(data.images || []);
      } catch (error) {
        console.error('Error fetching templates:', error);
        setTemplates([])
        showError(error instanceof Error ? error.message : 'Failed to fetch templates. Please try again.')
      } finally {
        setIsLoading(false);
      }
    };

    fetchTemplates();
  }, []);

  // Open full image
  const openFullImage = (src: string) => {
    setFullImageSrc(src)
    setIsFullImageOpen(true)
    // Prevent body scrolling when modal is open
    document.body.style.overflow = 'hidden'
  }

  // Close full image
  const closeFullImage = () => {
    setIsFullImageOpen(false)
    // Restore body scrolling
    document.body.style.overflow = 'auto'
  }

  // Unified template switching animation function
  const changeTemplate = (direction: 'left' | 'right') => {
    // If animation is in progress, don't trigger again
    if (isTransitioning || isProcessingSwipeRef.current) return;
    
    isProcessingSwipeRef.current = true;
    
    // Calculate the index of the next/previous template
    const newIndex = direction === 'left'
      ? (currentTemplate === templates.length - 1 ? 0 : currentTemplate + 1)
      : (currentTemplate === 0 ? templates.length - 1 : currentTemplate - 1);
    
    // Set transition states
    setExitingTemplate(currentTemplate);
    setIsTransitioning(true);
    setTransitionDirection(direction);
    setNextTemplateIndex(newIndex);
    
    // Use phased animation to avoid flickering
    const animationDuration = 550;
    
    // Step 1: Update current template (before animation ends)
    setTimeout(() => {
      setCurrentTemplate(newIndex);
      // First cancel transition state to make main template visible
      setIsTransitioning(false);
      
      // Add fade out effect to animation elements
      if (exitingFrameRef.current) {
        exitingFrameRef.current.style.opacity = '0';
        exitingFrameRef.current.style.transition = 'opacity 300ms ease-out';
      }
    }, animationDuration - 50);
    
    // Step 2: Wait for main template to display and animation elements to fade out, then remove animation elements
    setTimeout(() => {
      setExitingTemplate(null);
      setNextTemplateIndex(null);
      isProcessingSwipeRef.current = false;
    }, animationDuration + 250); // Give the main template some time to display first
  };

  // Reset scroll position of similar memes container
  const resetScrollPosition = () => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0
    }
  }

  // Get current similar memes count
  const getCurrentSimilarMemesCount = () => {
    return similarMemesCount[currentTemplate] || 4 // Default to 4 if not set
  }

  // Handle touch start
  const handleTouchStart = (e: TouchEvent) => {
    setTouchEnd(null) // Reset touchEnd
    setTouchStart(e.targetTouches[0].clientX)
  }

  // Handle touch move
  const handleTouchMove = (e: TouchEvent) => {
    setTouchEnd(e.targetTouches[0].clientX)
  }

  // Handle touch end
  const handleTouchEnd = () => {
    if (!touchStart || !touchEnd || isProcessingSwipeRef.current) return
    
    const distance = touchStart - touchEnd
    const isLeftSwipe = distance > minSwipeDistance
    const isRightSwipe = distance < -minSwipeDistance
    
    // Directly call the unified animation function
    if (isLeftSwipe) {
      changeTemplate('left');
    } else if (isRightSwipe) {
      changeTemplate('right');
    }
    
    // Reset values
    setTouchStart(null)
    setTouchEnd(null)
  }

  // Reset scroll position when template changes
  useEffect(() => {
    resetScrollPosition()
  }, [currentTemplate])

  useEffect(() => {
    // Ensure body scrolling is restored when component unmounts
    return () => {
      document.body.style.overflow = 'auto'
    }
  }, [])

  // Utility function to show error toast
  const showError = (message: string) => {
    setShowErrorToast(false);
    
    setErrorMessage(message);
    
    setTimeout(() => {
      setShowErrorToast(true);
    }, 50);
  };

  // Function to handle error toast closing
  const handleCloseErrorToast = () => {
    setShowErrorToast(false);
    setErrorMessage("");
  };

  // Handle upload button click
  const handleUploadClick = () => {
    if (!isUploading) fileInputRef.current?.click();
  };

  // Handle file upload
  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || isUploading) return
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) {
      showError('Choose a JPEG, PNG, WebP, or GIF image.'); return
    }
    if (file.size > 10 * 1024 * 1024) { showError('Image size should be less than 10 MB.'); return }
    setIsUploading(true)
    try {
      const configResponse = await fetch('/api/uploads')
      const config = await configResponse.json()
      if (!configResponse.ok) throw new Error(config.error || 'Upload unavailable.')
      let response: Response
      if (config.direct) {
        const owner = localStorage.getItem('user_uid')
        const extension = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' })[file.type]!
        const blob = await upload(`uploads/${owner}/${createRequestId()}.${extension}`, file, { access: 'public', handleUploadUrl: '/api/uploads', contentType: file.type })
        response = await fetch('/api/uploads/complete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: blob.url }) })
      } else {
        const form = new FormData(); form.append('file', file)
        response = await fetch('/api/uploads', { method: 'POST', body: form })
      }
      const result = await response.json()
      if (!response.ok || !result.success) throw new Error(result.error || 'Upload failed.')
      setTemplates(previous => [...previous, result.image])
      setCurrentTemplate(templates.length)
    } catch (error) { showError(error instanceof Error ? error.message : 'Upload failed. Please try again.') }
    finally { setIsUploading(false) }
  }

  // Handle generate result - modified to jump to generating page immediately
  const handleGenerateResult = async () => {
    if (templates.length === 0 || isUploading) return;
    
    try {
      // Get UID from localStorage
      const uid = localStorage.getItem('user_uid');
      
      if (!uid) {
        showError('User not registered. Please return to the landing page.');
        return;
      }
      
      // Get current template
      const currentTemplateImage = templates[currentTemplate];
      
      // Store the generation parameters in localStorage
      localStorage.setItem('generation_params', JSON.stringify({
        user_id: uid,
        template_image: currentTemplateImage,
        request_id: createRequestId(),
      }));
      
      // Navigate to generating page immediately
      router.push('/generating');
      
    } catch (error) {
      console.error('Error preparing generation:', error);
      showError('An error occurred. Please try again.');
    }
  };

  return (
    <div className="flex flex-col max-w-md mx-auto min-h-screen">
      {/* Header */}
      <Header 
        onBack={() => router.push("/meme-generator")} 
        onTutorialClick={() => setShowTutorial(true)}
      />

      {/* Tutorial Modal */}
      <TutorialModal 
        isOpen={showTutorial} 
        onClose={() => setShowTutorial(false)} 
        initialStep={3} // Index 3 corresponds to tutorial_template.png
      />

      {/* Template Preview with navigation arrows */}
      <div className="px-6 py-4 xs:px-4 xs:py-3 flex justify-center relative">
        {/* Left navigation arrow */}
        <button 
          onClick={() => changeTemplate('right')}
          className="absolute left-2 top-1/2 transform -translate-y-1/2 z-50 w-8 h-8 bg-[#333333] rounded-full flex items-center justify-center text-white"
          disabled={isLoading || templates.length === 0}
        >
          <ChevronLeft size={20} />
        </button>

        {/* Image container with frame - with touch events */}
        <div 
          ref={templateContainerRef}
          className="relative overflow-hidden"
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          style={{ perspective: '800px' }}
        >
          {isLoading ? (
            <div className="w-[240px] h-[250px] flex items-center justify-center">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-[#333333]"></div>
            </div>
          ) : templates.length === 0 ? (
            <div className="w-[240px] h-[250px] flex items-center justify-center text-center p-4">
              <p>No templates available. Please try again later.</p>
            </div>
          ) : (
            <>
              {/* Current template */}
              <div 
                ref={currentFrameRef}
                className={`relative transition-opacity duration-500 ease-out ${
                  isTransitioning ? 'pointer-events-none opacity-0' : 'opacity-100'
                }`}
                style={{ 
                  transformStyle: 'preserve-3d',
                  backfaceVisibility: 'hidden'
                }}
              >
                {/* Frame 1 (background) */}
                <div className="relative w-[240px] h-[250px]">
                  <Image
                    src="/template_frame1.png"
                    alt="Template frame background"
                    fill
                    className="object-contain"
                  />
                </div>
                
                {/* Template image */}
                <div 
                  className="absolute inset-0 rounded-lg overflow-hidden"
                  style={{ 
                    top: '10%', 
                    left: '10%', 
                    right: '10%', 
                    bottom: '20%' 
                  }}
                  onClick={() => {
                    openFullImage(templates[currentTemplate])
                  }}
                >
                  <Image
                    src={templates[currentTemplate] || "/placeholder.svg"}
                    alt="Meme template"
                    fill
                    className="object-cover z-20 rounded-lg"
                    draggable={false}
                  />
                </div>
                
                {/* Frame 2 (overlay) */}
                <div className="absolute inset-0 pointer-events-none">
                  <Image
                    src="/template_frame2.png"
                    alt="Template frame overlay"
                    fill
                    className="object-contain z-10"
                    draggable={false}
                  />
                </div>

                {/* Dimensions label - changed to gray */}
                <div className="absolute bottom-0 left-0 right-0 bg-[#666666] text-white text-center py-1 rounded-b-lg z-40">
                  <span className="text-sm"><i>Meme Template Tags</i></span>
                </div>
              </div>
              
              {/* Exiting template */}
              {exitingTemplate !== null && (
                <div 
                  ref={exitingFrameRef}
                  className="absolute top-0 left-0 w-full h-full"
                  style={{
                    animation: transitionDirection === 'left' 
                      ? 'flipPageLeft 550ms cubic-bezier(0.4, 0.0, 0.2, 1) forwards' 
                      : 'flipPageRight 550ms cubic-bezier(0.4, 0.0, 0.2, 1) forwards',
                    transformStyle: 'preserve-3d',
                    transformOrigin: transitionDirection === 'left' ? 'left center' : 'right center',
                    backfaceVisibility: 'hidden',
                    zIndex: 20
                  }}
                >
                  {/* Frame 1 (background) */}
                  <div className="relative w-[240px] h-[250px]">
                    <Image
                      src="/template_frame1.png"
                      alt="Template frame background"
                      fill
                      className="object-contain"
                    />
                  </div>
                  
                  {/* Template image */}
                  <div 
                    className="absolute inset-0 rounded-lg overflow-hidden"
                    style={{ 
                      top: '10%', 
                      left: '10%', 
                      right: '10%', 
                      bottom: '20%' 
                    }}
                  >
                    <Image
                      src={templates[exitingTemplate] || "/placeholder.svg"}
                      alt="Previous meme template"
                      fill
                      className="object-cover z-20 rounded-lg"
                      draggable={false}
                    />
                  </div>
                  
                  {/* Frame 2 (overlay) */}
                  <div className="absolute inset-0 pointer-events-none">
                    <Image
                      src="/template_frame2.png"
                      alt="Template frame overlay"
                      fill
                      className="object-contain z-10"
                      draggable={false}
                    />
                  </div>

                  {/* Dimensions label */}
                  <div className="absolute bottom-0 left-0 right-0 bg-[#666666] text-white text-center py-1 rounded-b-lg z-40">
                    <span className="text-sm"><i>Meme Template Tags</i></span>
                  </div>
                  
                  {/* Shadow effect enhances page-turning feel */}
                  <div 
                    className="absolute inset-0 z-30 pointer-events-none"
                    style={{
                      background: transitionDirection === 'left' 
                        ? 'linear-gradient(to right, rgba(0,0,0,0.3) 0%, rgba(0,0,0,0) 70%)' 
                        : 'linear-gradient(to left, rgba(0,0,0,0.3) 0%, rgba(0,0,0,0) 70%)',
                      opacity: 0.8
                    }}
                  />
                </div>
              )}
              
              {/* Next template (entering) */}
              {nextTemplateIndex !== null && (
                <div 
                  className="absolute top-0 left-0 w-full h-full"
                  style={{
                    animation: transitionDirection === 'left' 
                      ? 'revealPageLeft 550ms cubic-bezier(0.4, 0.0, 0.2, 1) forwards'
                      : 'revealPageRight 550ms cubic-bezier(0.4, 0.0, 0.2, 1) forwards',
                    transformStyle: 'preserve-3d',
                    transformOrigin: transitionDirection === 'left' ? 'right center' : 'left center',
                    backfaceVisibility: 'hidden',
                    zIndex: 10
                  }}
                >
                  {/* Frame 1 (background) */}
                  <div className="relative w-[240px] h-[250px]">
                    <Image
                      src="/template_frame1.png"
                      alt="Template frame background"
                      fill
                      className="object-contain"
                    />
                  </div>
                  
                  {/* Template image */}
                  <div 
                    className="absolute inset-0 rounded-lg overflow-hidden"
                    style={{ 
                      top: '10%', 
                      left: '10%', 
                      right: '10%', 
                      bottom: '20%' 
                    }}
                  >
                    <Image
                      src={templates[nextTemplateIndex] || "/placeholder.svg"}
                      alt="Next meme template"
                      fill
                      className="object-cover z-20 rounded-lg"
                      draggable={false}
                    />
                  </div>
                  
                  {/* Frame 2 (overlay) */}
                  <div className="absolute inset-0 pointer-events-none">
                    <Image
                      src="/template_frame2.png"
                      alt="Template frame overlay"
                      fill
                      className="object-contain z-10"
                      draggable={false}
                    />
                  </div>

                  {/* Dimensions label */}
                  <div className="absolute bottom-0 left-0 right-0 bg-[#666666] text-white text-center py-1 rounded-b-lg z-40">
                    <span className="text-sm"><i>Meme Template Tags</i></span>
                  </div>
                  
                  {/* Shadow effect enhances page-turning feel */}
                  <div 
                    className="absolute inset-0 z-30 pointer-events-none"
                    style={{
                      background: transitionDirection === 'left' 
                        ? 'linear-gradient(to left, rgba(0,0,0,0.2) 0%, rgba(0,0,0,0) 70%)' 
                        : 'linear-gradient(to right, rgba(0,0,0,0.2) 0%, rgba(0,0,0,0) 70%)',
                      opacity: 0.6
                    }}
                  />
                </div>
              )}
            </>
          )}
        </div>

        {/* Right navigation arrow */}
        <button 
          onClick={() => changeTemplate('left')}
          className="absolute right-2 top-1/2 transform -translate-y-1/2 z-50 w-8 h-8 bg-[#333333] rounded-full flex items-center justify-center text-white"
          disabled={isLoading || templates.length === 0}
        >
          <ChevronRight size={20} />
        </button>
      </div>

      {/* Pagination dots */}
      <div className="flex justify-center space-x-2 mt-4">
        {templates.map((_, index) => (
          <button
            key={index}
            className={`w-2 h-2 rounded-full ${index === currentTemplate ? "bg-[#333333]" : "bg-gray-300"}`}
            onClick={() => {
              setCurrentTemplate(index)
              resetScrollPosition()
            }}
            disabled={isLoading}
          />
        ))}
      </div>

      {/* Upload and Next buttons */}
      <div className="px-6 mt-4 flex gap-3">
        {/* Hidden file input */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleFileUpload}
          disabled={isUploading}
          className="hidden"
        />
        
        {/* Upload button */}
        <button
          onClick={handleUploadClick}
          disabled={isLoading || isUploading}
          className={`flex-1 py-3 rounded-full text-center font-phudu text-lg border-2 ${
            isLoading
              ? "bg-gray-400 text-gray-200 cursor-not-allowed border-gray-400" 
              : "bg-white text-[#333333] border-[#333333] hover:bg-gray-100 transition-colors"
          }`}
        >
          {isUploading ? 'UPLOADING...' : 'UPLOAD'}
        </button>
        
        {/* Next button */}
        <button
          onClick={handleGenerateResult}
          disabled={isLoading || isUploading || templates.length === 0}
          className={`flex-1 py-3 rounded-full text-center font-phudu text-lg ${
            isLoading || templates.length === 0
              ? "bg-gray-400 text-gray-200 cursor-not-allowed" 
              : "bg-[#333333] text-white hover:bg-[#555555] transition-colors"
          }`}
        >
          NEXT
        </button>
      </div>

      {/* Similar memes section with horizontal scrolling */}
      <div className="px-6 mt-8 xs:mt-6">
        <h2 className="text-lg font-inika uppercase text-[#666666] mb-2">MEME USING THE SAME TEMPLATE</h2>
        
        {/* Horizontally scrollable container */}
        <div 
          ref={scrollRef}
          className="overflow-x-auto hide-scrollbar pb-4"
          style={{ scrollbarWidth: 'none' }}
        >
          {isLoading ? (
            <div className="flex items-center justify-center h-[150px]">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[#333333]"></div>
            </div>
          ) : templates.length > 0 && templates[currentTemplate] ? (
            <div className="grid grid-rows-2 xs:grid-rows-1 grid-flow-col gap-2 w-max">
              {/* Generate random number of similar memes for the current template */}
              {Array.from({ length: getCurrentSimilarMemesCount() }).map((_, index) => (
                <div 
                  key={index} 
                  className="w-[150px] h-[150px] border border-[#333333] rounded-lg overflow-hidden cursor-pointer"
                  onClick={() => openFullImage(templates[currentTemplate])}
                >
                  <Image
                    src={templates[currentTemplate]}
                    alt={`Similar meme ${index + 1}`}
                    width={150}
                    height={150}
                    className="w-full h-full object-cover"
                    draggable={false}
                  />
                </div>
              ))}
            </div>
          ) : (
            <div className="flex items-center justify-center h-[150px] text-gray-500">
              <p>No similar memes available</p>
            </div>
          )}
        </div>
      </div>

      {/* Full image viewer modal */}
      {isFullImageOpen && (
        <div 
          className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4"
          onClick={closeFullImage}
        >
          <div className="relative max-w-full max-h-full">
            <Image
              src={fullImageSrc}
              alt="Full size meme template"
              width={800}
              height={800}
              className="max-h-[90vh] w-auto object-contain"
            />
            <button 
              className="absolute top-4 right-4 bg-white rounded-full w-8 h-8 flex items-center justify-center"
              onClick={closeFullImage}
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Custom animations */}
      <style jsx global>{`
        @keyframes flipPageLeft {
          0% {
            transform: rotateY(0deg) translateZ(0);
            opacity: 1;
          }
          100% {
            transform: rotateY(-75deg) translateZ(-100px);
            opacity: 0;
          }
        }
        
        @keyframes flipPageRight {
          0% {
            transform: rotateY(0deg) translateZ(0);
            opacity: 1;
          }
          100% {
            transform: rotateY(75deg) translateZ(-100px);
            opacity: 0;
          }
        }
        
        @keyframes revealPageLeft {
          0% {
            transform: rotateY(45deg) translateZ(-50px);
            opacity: 0;
          }
          100% {
            transform: rotateY(0deg) translateZ(0);
            opacity: 1;
          }
        }
        
        @keyframes revealPageRight {
          0% {
            transform: rotateY(-45deg) translateZ(-50px);
            opacity: 0;
          }
          100% {
            transform: rotateY(0deg) translateZ(0);
            opacity: 1;
          }
        }
        
        .hide-scrollbar::-webkit-scrollbar {
          display: none;
        }
        .hide-scrollbar {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }
      `}</style>

      {/* Error Toast Notification */}
      <AnimatePresence>
        {showErrorToast && (
          <ErrorToast 
            message={errorMessage}
            isVisible={showErrorToast}
            onClose={handleCloseErrorToast}
            autoHideDuration={5000}
          />
        )}
      </AnimatePresence>
    </div>
  )
}
