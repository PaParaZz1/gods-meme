"use client"

import { createRequestId } from "@/lib/request-id"

import { useState, useEffect } from "react"
import { useRouter } from "next/navigation"
import Image from "next/image"

export default function GeneratingPage() {
  const router = useRouter()
  const [progress, setProgress] = useState(0)
  const [showMeme, setShowMeme] = useState(false)
  const [imageIndex, setImageIndex] = useState(0)
  const [isApiComplete, setIsApiComplete] = useState(false)
  const [generatedImage, setGeneratedImage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  
  // Array of image paths for the animation sequence
  const animationImages = [
    "/template1.jpg",
    "/template2.jpg",
    "/template3.jpg",
    "/template4.jpg",
    "/template5.jpg",
  ]
  
  // Persist a request ID before the first await, so refreshes and Strict Mode reuse the same job.
  useEffect(() => {
    const controller = new AbortController()
    const run = async () => {
      try {
        const regeneration = localStorage.getItem('regeneration_params')
        const key = regeneration ? 'regeneration_params' : 'generation_params'
        const saved = regeneration || localStorage.getItem(key)
        if (!saved) throw new Error('Generation parameters not found. Please choose a template.')
        const params = JSON.parse(saved)
        params.request_id ||= createRequestId()
        localStorage.setItem(key, JSON.stringify(params))
        const post = async (url: string, body: unknown) => {
          const response = await fetch(url, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body), signal: controller.signal,
          })
          const result = await response.json()
          if (!response.ok || !result.success) throw new Error(result.error || 'Generation failed. Please try again.')
          return result
        }
        let result = await post(regeneration ? '/api/regenerate' : '/api/get_result', params)
        const jobId = result.job_id
        const deadline = Date.now() + 280000
        while (result.status !== 'succeeded') {
          if (Date.now() > deadline) throw new Error('Generation timed out. Please try again.')
          await new Promise<void>((resolve, reject) => {
            const onAbort = () => { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')) }
            const timer = setTimeout(() => { controller.signal.removeEventListener('abort', onAbort); resolve() }, 1500)
            controller.signal.addEventListener('abort', onAbort, { once: true })
            if (controller.signal.aborted) onAbort()
          })
          result = await post('/api/get_result', { user_id: params.user_id, job_id: jobId })
        }
        if (!result.generated_image) throw new Error('The generated image is missing.')
        localStorage.setItem('generated_image', result.generated_image)
        localStorage.setItem('generated_job_id', jobId)
        if (regeneration) localStorage.removeItem('regeneration_params')
        setGeneratedImage(result.generated_image)
        setIsApiComplete(true)
      } catch (error) {
        if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Generation failed.')
      }
    }
    run()
    return () => controller.abort()
  }, [])

  // Cycle through animation images
  useEffect(() => {
    if (showMeme) return; // Stop animation when meme is ready
    
    const imageInterval = setInterval(() => {
      setImageIndex(prev => (prev + 1) % animationImages.length);
    }, 800);
    
    return () => clearInterval(imageInterval);
  }, [showMeme, animationImages.length]);
  
  // Simulate progress bar growth and handle completion
  useEffect(() => {
    const interval = setInterval(() => {
      setProgress(prev => {
        let newProgress = prev;
        
        // If API is complete, accelerate to 100%
        if (isApiComplete && prev < 95) {
          newProgress = Math.min(95 + Math.random() * 5, 100);
        } else if (prev < 90) {
          // Normal progress increase, but slow down near the end if API isn't complete
          newProgress = prev + Math.random() * 2 + 0.5;
        } else if (isApiComplete) {
          // API is complete and we're near the end, finish up
          newProgress = prev + Math.random() * 3 + 2;
        } else {
          // API not complete yet, slow progress near the end
          newProgress = Math.min(95, prev + Math.random() * 0.5 + 0.2);
        }
        
        newProgress = Math.min(newProgress, 100);
        
        // When progress reaches 100% and API is complete
        if (newProgress >= 100 && isApiComplete) {
          clearInterval(interval);
          setShowMeme(true);
          
          // Navigate to results page after a short delay
          setTimeout(() => {
            router.push("/generation-result");
          }, 1000);
        }
        
        return newProgress;
      });
    }, 100);

    return () => clearInterval(interval);
  }, [isApiComplete, router]);
  
  // Handle errors
  useEffect(() => {
    if (error) {
      // Show error and redirect back
      setTimeout(() => {
        alert(`Error: ${error}`);
        router.push("/template-selection");
      }, 2000);
    }
  }, [error, router]);

  return (
    <div className="flex flex-col items-center min-h-screen bg-white">
      
      {/* Main content - centered vertically and horizontally */}
      <div className="flex-1 flex flex-col items-center justify-center w-[75%] -mt-16">
        <div className="w-full max-w-md flex flex-col items-center">
          {/* Title */}
          <h1 className="font-inika text-2xl text-center mb-8 italic">
            {error ? "Something went wrong..." :
             progress >= 100 ? "Your meme is ready!" : 
             "God is creating your meme..."}
          </h1>
          
          {/* Character animation using image sequence - larger and centered */}
          <div className="relative w-64 h-64 mb-8 flex items-center justify-center">
            {/* Show current animation frame */}
            <Image 
              src={animationImages[imageIndex]} 
              alt={"Template preview"} 
              width={256} 
              height={256} 
              className="rounded-lg shadow-md object-cover transition-opacity duration-300"
              priority
            />
          </div>
          
          {/* Progress bar container with relative positioning */}
          <div className="w-full relative mb-8 mt-6">
            {/* Cat animation that moves with progress - adjusted position */}
            <div 
              className="absolute bottom-full transition-all duration-300 ease-out"
              style={{ 
                left: `calc(${progress}% - 20px)`, 
              }}
            >
              <div className="relative h-10 w-10">
                <Image
                  src="/generating_cat.gif"
                  alt="Loading cat"
                  fill
                  className="object-contain"
                  priority
                />
              </div>
            </div>
            
            {/* Progress bar without percentage inside */}
            <div className="w-full bg-gray-200 rounded-sm h-2 overflow-hidden">
              <div 
                className="bg-[#333333] h-2 rounded-sm transition-all duration-300 ease-out"
                style={{ width: `${progress}%` }}
              >
              </div>
            </div>
            
            {/* Percentage display that moves with progress */}
            <div 
              className="absolute transition-all duration-300 ease-out mt-1"
              style={{ 
                left: `calc(${progress}% - 12px)`, 
                top: '100%'
              }}
            >
              <span className="text-[#333333] font-bold text-phudu">{Math.round(progress)}%</span>
            </div>
          </div>
          
          {/* Loading text prompts */}
          <div className={`text-center transition-opacity duration-300 ${showMeme || error ? 'opacity-0' : 'opacity-100'}`}>
            <p className="text-gray-600 font-phudu text-sm">
              {error ? "Please wait..." :
               progress < 30 ? "Gathering divine inspiration..." : 
               progress < 60 ? "Infusing with heavenly humor..." : 
               progress < 90 ? "Adding the final blessed touches..." : 
               "Your meme is almost ready!"}
            </p>
          </div>
        </div>
      </div>
      
      {/* Add some fun background elements */}
      <div className="fixed inset-0 pointer-events-none z-[-1] overflow-hidden">
        <div className="absolute h-20 w-20 bg-blue-100 rounded-full top-[10%] left-[15%] animate-float-particle1 opacity-30"></div>
        <div className="absolute h-16 w-16 bg-yellow-100 rounded-full top-[60%] left-[80%] animate-float-particle2 opacity-30"></div>
        <div className="absolute h-24 w-24 bg-purple-100 rounded-full top-[80%] left-[30%] animate-float-particle3 opacity-30"></div>
      </div>
    </div>
  )
} 